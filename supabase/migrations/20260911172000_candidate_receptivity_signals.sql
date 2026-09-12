-- A5-18: deterministic receptivity signals. One immutable, checksummed signal
-- policy is active; the worker computes each eligible result's signals in the
-- domain and settles them here as immutable evaluations. The protected results
-- page gains signals, a Fit x Receptivity quadrant, three sorts and a Run
-- summary. Nothing here contacts a provider.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911172000','20260908022000',null);

-- The closed flag vocabulary, in the domain's order.
create function private.candidate_signal_flag_keys()
returns text[] language sql immutable parallel safe set search_path='' as $function$
  select array[
    'between_jobs','recently_left','recently_started','pre_cliff',
    'post_cliff_window','fully_vested','big_company_fully_vested',
    'title_stagnation','management_drift','employer_status_deleted',
    'founder_of_shutdown_company','profile_updated_within_30d',
    'open_to_work_retrieved','employer_acquired',
    'employer_headcount_decline_6m','stale_funding',
    'employer_next_round_trigger','employer_layoff_event'
  ]::text[]
$function$;

create function private.candidate_signal_json_integer(
  p_value jsonb,p_minimum integer,p_maximum integer
)
returns boolean language plpgsql immutable set search_path='' as $function$
begin
  if pg_catalog.jsonb_typeof(p_value) is distinct from 'number' then
    return false;
  end if;
  return p_value::numeric=pg_catalog.trunc(p_value::numeric)
    and p_value::numeric between p_minimum and p_maximum;
exception when others then return false;
end
$function$;

-- Mirrors the domain policy content shape; the table check pins its checksum.
create function private.candidate_signal_policy_content_is_valid(p_policy jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
begin
  if not private.enrichment_json_keys(p_policy,array[
      'baselineScore','quadrant','schemaVersion','scoreMaximum','scoreMinimum',
      'thresholds','weights'])
    or p_policy->'schemaVersion' is distinct from '1'::jsonb
    or not private.candidate_signal_json_integer(p_policy->'baselineScore',-1000000,1000000)
    or not private.candidate_signal_json_integer(p_policy->'scoreMinimum',-1000000,1000000)
    or not private.candidate_signal_json_integer(p_policy->'scoreMaximum',-1000000,1000000)
    or (p_policy->>'scoreMinimum')::integer>(p_policy->>'scoreMaximum')::integer
    or not private.enrichment_json_keys(p_policy->'weights',private.candidate_signal_flag_keys())
    or exists(select 1 from pg_catalog.jsonb_each(p_policy->'weights') weight(key,value)
      where not private.candidate_signal_json_integer(weight.value,-1000000,1000000))
    or not private.enrichment_json_keys(p_policy->'thresholds',array[
      'bigCompanyMinimumHeadcount','fullyVestedMinimumMonths',
      'headcountDecline6mMaximumBp','layoffEventMaximumDays',
      'nextRoundTriggerMaximumDays','postCliffMaximumMonths',
      'postCliffMinimumMonths','preCliffMonthsBelow',
      'profileUpdatedMaximumDays','recentlyLeftMaximumDays',
      'recentlyStartedMonthsBelow','staleFundingMinimumMonths',
      'titleStagnationMinimumMonths'])
    or exists(select 1 from pg_catalog.jsonb_each(p_policy->'thresholds') threshold(key,value)
      where not private.candidate_signal_json_integer(threshold.value,-1000000,1000000))
    or not private.enrichment_json_keys(p_policy->'quadrant',array[
      'likelyToMoveMinimumScore','strongFitTiers'])
    or not private.candidate_signal_json_integer(
      p_policy#>'{quadrant,likelyToMoveMinimumScore}',-1000000,1000000)
    or pg_catalog.jsonb_typeof(p_policy#>'{quadrant,strongFitTiers}') is distinct from 'array'
    or pg_catalog.jsonb_array_length(p_policy#>'{quadrant,strongFitTiers}') not between 1 and 3
    or exists(select 1 from pg_catalog.jsonb_array_elements(p_policy#>'{quadrant,strongFitTiers}') tier(value)
      where not private.candidate_signal_json_integer(tier.value,1,3))
  then
    return false;
  end if;
  return true;
exception when others then return false;
end
$function$;

create function private.candidate_signals_json_is_valid(p_signals jsonb)
returns boolean language plpgsql immutable set search_path='' as $function$
begin
  if not private.enrichment_json_keys(p_signals,array['flags','measures','schemaVersion'])
    or p_signals->'schemaVersion' is distinct from '1'::jsonb
    or not private.enrichment_json_keys(p_signals->'flags',private.candidate_signal_flag_keys())
    or exists(select 1 from pg_catalog.jsonb_each(p_signals->'flags') flag(key,value)
      where flag.value not in('"met"'::jsonb,'"not_met"'::jsonb,'"unknown"'::jsonb))
    or not private.enrichment_json_keys(p_signals->'measures',array[
      'company_tenure_months','current_role_tenure_months'])
    or exists(select 1 from pg_catalog.jsonb_each(p_signals->'measures') measure(key,value)
      where measure.value<>'null'::jsonb and (
        not private.enrichment_json_keys(measure.value,array['maximumMonths','minimumMonths'])
        or not private.candidate_signal_json_integer(measure.value->'minimumMonths',0,12000)
        or not private.candidate_signal_json_integer(measure.value->'maximumMonths',0,12000)
        or (measure.value->>'minimumMonths')::integer>(measure.value->>'maximumMonths')::integer))
  then
    return false;
  end if;
  return true;
exception when others then return false;
end
$function$;

create function private.candidate_signal_inputs_json_is_valid(p_inputs jsonb)
returns boolean language sql immutable set search_path='' as $function$
  select coalesce(
    private.enrichment_json_keys(p_inputs,array[
      'companyEvents','employerFacts','retrievalFlags','schemaVersion'])
    and p_inputs->'schemaVersion'='1'::jsonb
    and p_inputs->'companyEvents' in('"loaded"'::jsonb,'"unavailable"'::jsonb)
    and p_inputs->'employerFacts' in('"loaded"'::jsonb,'"incomplete"'::jsonb,'"not_requested"'::jsonb)
    and p_inputs->'retrievalFlags' in('"loaded"'::jsonb,'"incomplete"'::jsonb,'"not_requested"'::jsonb),
    false)
$function$;

-- Known flags over every flag in basis points, rounded half up, exactly as
-- candidateSignalCoverageBp computes it.
create function private.candidate_signal_coverage_bp(p_signals jsonb)
returns integer language sql immutable set search_path='' as $function$
  select ((select pg_catalog.count(*)::integer
      from pg_catalog.jsonb_each(p_signals->'flags') flag(key,value)
      where flag.value<>'"unknown"'::jsonb)*20000
    +pg_catalog.cardinality(private.candidate_signal_flag_keys()))
    /(pg_catalog.cardinality(private.candidate_signal_flag_keys())*2)
$function$;

-- Baseline plus the weight of every met flag, clamped: scoreCandidateReceptivity.
create function private.candidate_signal_receptivity_score(
  p_signals jsonb,p_policy jsonb
)
returns integer language sql immutable set search_path='' as $function$
  select least((p_policy->>'scoreMaximum')::integer,greatest(
    (p_policy->>'scoreMinimum')::integer,
    (p_policy->>'baselineScore')::integer+coalesce((
      select pg_catalog.sum((p_policy->'weights'->>flag.key)::integer)::integer
      from pg_catalog.jsonb_each(p_signals->'flags') flag(key,value)
      where flag.value='"met"'::jsonb),0)))
$function$;

create table app.candidate_signal_policies (
  id text primary key,
  version_number integer not null,
  schema_version smallint not null,
  policy_json jsonb not null,
  policy_checksum text not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  activated_at timestamptz,
  retired_at timestamptz,
  constraint candidate_signal_policies_version_key unique(version_number),
  constraint candidate_signal_policies_values_check check((
    id ~ '^[a-z0-9][a-z0-9._:-]{0,127}$'
    and version_number between 1 and 1000000
    and schema_version=1
    and private.candidate_signal_policy_content_is_valid(policy_json)
    and policy_checksum ~ '^[0-9a-f]{64}$'
    and policy_checksum=private.strategy_sha256(private.strategy_canonical_json(policy_json))
    and (retired_at is null or (activated_at is not null and retired_at>=activated_at))) is true)
);
-- Every policy row has schema version 1, so this admits one active row.
create unique index candidate_signal_policies_one_active_idx
  on app.candidate_signal_policies(schema_version)
  where activated_at is not null and retired_at is null;

create function private.protect_candidate_signal_policy()
returns trigger language plpgsql set search_path='' as $function$
begin
  if tg_op='DELETE' then
    raise exception using errcode='55000',
      message='Candidate signal policies cannot be deleted.';
  end if;
  if (pg_catalog.to_jsonb(new)-'activated_at'-'retired_at')
      is distinct from (pg_catalog.to_jsonb(old)-'activated_at'-'retired_at')
    or (old.activated_at is not null
      and new.activated_at is distinct from old.activated_at)
    or (old.retired_at is not null
      and new.retired_at is distinct from old.retired_at)
    or (old.activated_at is null and new.retired_at is not null) then
    raise exception using errcode='55000',
      message='Candidate signal policy content and lifecycle are immutable.';
  end if;
  return new;
end
$function$;

create trigger candidate_signal_policies_immutable
before update or delete on app.candidate_signal_policies
for each row execute function private.protect_candidate_signal_policy();

-- Seeded active: signals are deterministic and call no provider. The checksum
-- equals candidateSignalPolicyV1.checksum in packages/domain; the check above
-- recomputes it from the stored content, so either side changing fails here.
insert into app.candidate_signal_policies(
  id,version_number,schema_version,policy_json,policy_checksum,activated_at
) values (
  'candidate-signals-2026-09-11-v1',1,1,
  '{"baselineScore":25,"quadrant":{"likelyToMoveMinimumScore":50,"strongFitTiers":[1,2]},"schemaVersion":1,"scoreMaximum":100,"scoreMinimum":0,"thresholds":{"bigCompanyMinimumHeadcount":1000,"fullyVestedMinimumMonths":46,"headcountDecline6mMaximumBp":-1000,"layoffEventMaximumDays":365,"nextRoundTriggerMaximumDays":180,"postCliffMaximumMonths":18,"postCliffMinimumMonths":12,"preCliffMonthsBelow":12,"profileUpdatedMaximumDays":30,"recentlyLeftMaximumDays":90,"recentlyStartedMonthsBelow":6,"staleFundingMinimumMonths":24,"titleStagnationMinimumMonths":36},"weights":{"between_jobs":35,"big_company_fully_vested":5,"employer_acquired":15,"employer_headcount_decline_6m":15,"employer_layoff_event":20,"employer_next_round_trigger":12,"employer_status_deleted":25,"founder_of_shutdown_company":15,"fully_vested":10,"management_drift":-5,"open_to_work_retrieved":20,"post_cliff_window":10,"pre_cliff":-10,"profile_updated_within_30d":5,"recently_left":5,"recently_started":-25,"stale_funding":8,"title_stagnation":8}}'::jsonb,
  '1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b',
  pg_catalog.transaction_timestamp()
);

create table app.candidate_signal_evaluations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_result_id uuid not null
    references app.sourcing_run_results(id) on delete restrict,
  sourcing_run_id uuid not null references app.sourcing_runs(id) on delete restrict,
  person_id uuid not null references app.people(id) on delete restrict,
  profile_snapshot_id uuid not null
    references app.person_profile_snapshots(id) on delete restrict,
  signal_policy_id text not null
    references app.candidate_signal_policies(id) on delete restrict,
  policy_checksum text not null,
  signals_schema_version smallint not null,
  as_of_date_utc date not null,
  signals_json jsonb not null,
  receptivity_score smallint not null,
  signal_coverage_bp integer not null,
  inputs_json jsonb not null,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_signal_evaluations_result_policy_key
    unique(sourcing_run_result_id,signal_policy_id),
  constraint candidate_signal_evaluations_values_check check((
    policy_checksum ~ '^[0-9a-f]{64}$'
    and signals_schema_version=1
    and private.candidate_signals_json_is_valid(signals_json)
    and receptivity_score between 0 and 100
    and signal_coverage_bp=private.candidate_signal_coverage_bp(signals_json)
    and private.candidate_signal_inputs_json_is_valid(inputs_json)) is true)
);
create index candidate_signal_evaluations_run_idx
  on app.candidate_signal_evaluations(sourcing_run_id,sourcing_run_result_id);
create index candidate_signal_evaluations_person_idx
  on app.candidate_signal_evaluations(person_id);
create index candidate_signal_evaluations_snapshot_idx
  on app.candidate_signal_evaluations(profile_snapshot_id);
create index candidate_signal_evaluations_policy_idx
  on app.candidate_signal_evaluations(signal_policy_id);

create trigger candidate_signal_evaluations_immutable
before update or delete on app.candidate_signal_evaluations
for each row execute function private.reject_immutable_product_row();

-- The bounded professional projection signals read: dated employment,
-- company identity/status/headcount and profile recency. No names, photos,
-- profile URLs, descriptions or education.
create function private.candidate_signal_profile(p_profile jsonb)
returns jsonb language sql immutable set search_path='' as $function$
  select pg_catalog.jsonb_build_object(
    'schemaVersion',case when p_profile->'schemaVersion'='2'::jsonb
      then '2'::jsonb else '1'::jsonb end,
    'collectionEvidence',pg_catalog.jsonb_build_object(
      'currentEmployment',pg_catalog.jsonb_build_object('truncated',
        case when p_profile#>'{collectionEvidence,currentEmployment,truncated}'='false'::jsonb
          then 'false'::jsonb else 'true'::jsonb end),
      'pastEmployment',pg_catalog.jsonb_build_object('truncated',
        case when p_profile#>'{collectionEvidence,pastEmployment,truncated}'='false'::jsonb
          then 'false'::jsonb else 'true'::jsonb end)),
    'profileUpdatedAt',coalesce(p_profile->'profileUpdatedAt','null'::jsonb),
    'currentEmployment',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ordinal',employment.value->'ordinal','scope','current',
        'companyName',coalesce(employment.value->'companyName','null'::jsonb),
        'companyProviderId',coalesce(employment.value->'companyProviderId','null'::jsonb),
        'companyStatus',coalesce(employment.value->'companyStatus','null'::jsonb),
        'companyHeadcount',coalesce(employment.value->'companyHeadcount','null'::jsonb),
        'title',coalesce(employment.value->'title','null'::jsonb),
        'startDate',coalesce(employment.value->'startDate','null'::jsonb),
        'endDate',coalesce(employment.value->'endDate','null'::jsonb)
      ) order by employment.ordinality)
      from pg_catalog.jsonb_array_elements(
        case when pg_catalog.jsonb_typeof(p_profile->'currentEmployment')='array'
          then p_profile->'currentEmployment' else '[]'::jsonb end
      ) with ordinality employment(value,ordinality)),'[]'::jsonb),
    'pastEmployment',coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'ordinal',employment.value->'ordinal','scope','past',
        'companyName',coalesce(employment.value->'companyName','null'::jsonb),
        'companyProviderId',coalesce(employment.value->'companyProviderId','null'::jsonb),
        'companyStatus',coalesce(employment.value->'companyStatus','null'::jsonb),
        'companyHeadcount',coalesce(employment.value->'companyHeadcount','null'::jsonb),
        'title',coalesce(employment.value->'title','null'::jsonb),
        'startDate',coalesce(employment.value->'startDate','null'::jsonb),
        'endDate',coalesce(employment.value->'endDate','null'::jsonb)
      ) order by employment.ordinality)
      from pg_catalog.jsonb_array_elements(
        case when pg_catalog.jsonb_typeof(p_profile->'pastEmployment')='array'
          then p_profile->'pastEmployment' else '[]'::jsonb end
      ) with ordinality employment(value,ordinality)),'[]'::jsonb)
  )
$function$;

create function private.candidate_signal_company_ids(p_profile jsonb)
returns table(provider_company_id bigint) language sql immutable set search_path='' as $function$
  select distinct private.employer_fact_company_id(employment.value)
  from pg_catalog.jsonb_array_elements(
    (case when pg_catalog.jsonb_typeof(p_profile->'currentEmployment')='array'
      then p_profile->'currentEmployment' else '[]'::jsonb end)
    ||(case when pg_catalog.jsonb_typeof(p_profile->'pastEmployment')='array'
      then p_profile->'pastEmployment' else '[]'::jsonb end)
  ) employment(value)
  where private.employer_fact_company_id(employment.value) is not null
$function$;

-- The same normalization app.company_events stores for normalized_company_name.
create function private.candidate_signal_company_names(p_profile jsonb)
returns table(normalized_company_name text) language sql immutable set search_path='' as $function$
  select distinct pg_catalog.lower(pg_catalog.regexp_replace(
    pg_catalog.btrim(employment.value#>>'{companyName,value}'),'\s+',' ','g'))
  from pg_catalog.jsonb_array_elements(
    (case when pg_catalog.jsonb_typeof(p_profile->'currentEmployment')='array'
      then p_profile->'currentEmployment' else '[]'::jsonb end)
    ||(case when pg_catalog.jsonb_typeof(p_profile->'pastEmployment')='array'
      then p_profile->'pastEmployment' else '[]'::jsonb end)
  ) employment(value)
  where employment.value#>>'{companyName,availability}'='present'
    and pg_catalog.jsonb_typeof(employment.value#>'{companyName,value}')='string'
    and pg_catalog.btrim(employment.value#>>'{companyName,value}')<>''
$function$;

create function private.candidate_signal_provider_person_id(p_profile jsonb)
returns bigint language plpgsql immutable set search_path='' as $function$
begin
  if p_profile#>>'{providerPersonId,availability}' is distinct from 'present'
    or pg_catalog.jsonb_typeof(p_profile#>'{providerPersonId,value}') is distinct from 'number'
    or (p_profile#>>'{providerPersonId,value}')::numeric
      <>pg_catalog.trunc((p_profile#>>'{providerPersonId,value}')::numeric)
  then return null; end if;
  return (p_profile#>>'{providerPersonId,value}')::bigint;
exception when others then return null;
end
$function$;

-- A filter-only retrieval flag from the Run generation's settled signal probe,
-- or null when no loaded probe asked about this Person.
create function private.candidate_signal_retrieval_flag(
  p_sourcing_run_id uuid,p_generation bigint,p_flag text,p_provider_person_id bigint
)
returns boolean language sql stable security definer set search_path='' as $function$
  select case when probe.state='loaded'
    then p_provider_person_id=any(probe.matched_provider_person_ids) end
  from app.sourcing_signal_probes probe
  where p_provider_person_id is not null
    and probe.sourcing_run_id=p_sourcing_run_id
    and probe.generation=p_generation
    and probe.flag=p_flag
    and p_provider_person_id=any(probe.provider_person_ids)
  order by (probe.state='loaded') desc,probe.chunk_ordinal
  limit 1
$function$;

-- Worker-only bounded input read. Suppression is rechecked for every row;
-- results that already carry an evaluation under the active policy are skipped.
create function private.load_candidate_signal_inputs(
  p_sourcing_run_id uuid,p_expected_generation bigint,p_after_result_id uuid,
  p_maximum_rows integer,p_include_employer_facts boolean,p_correlation_id uuid
)
returns jsonb language plpgsql stable security definer set search_path='' as $function$
declare
  job app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  policy_record app.candidate_signal_policies%rowtype;
  selected_ids uuid[];
  next_id uuid;
  facts_state text;
  flags_state text;
  events_available boolean;
  items_json jsonb;
begin
  if p_sourcing_run_id is null or p_expected_generation is null
    or p_correlation_id is null or p_include_employer_facts is null
    or p_maximum_rows is null or p_maximum_rows not between 1 and 50 then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into job from app.sourcing_run_jobs where sourcing_run_id=p_sourcing_run_id;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into run_record from app.sourcing_runs where id=p_sourcing_run_id;
  if run_record.id is null or run_record.status='cancelled'
    or job.work_generation<>p_expected_generation then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  select * into company_record from app.companies where id=job.company_id;
  select * into role_record from app.roles where id=job.role_id;
  if company_record.id is null or role_record.id is null
    or company_record.status<>'active' or company_record.archived_at is not null
    or role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  select * into policy_record from app.candidate_signal_policies
  where activated_at is not null and retired_at is null;
  if policy_record.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','policy_unavailable');
  end if;

  facts_state:=case
    when not p_include_employer_facts then 'not_requested'
    when exists(select 1 from app.employer_fact_requests request_row
        where request_row.sourcing_run_id=p_sourcing_run_id
          and request_row.generation=p_expected_generation
          and request_row.state in('pending','calling')) then 'incomplete'
    when exists(select 1 from app.employer_fact_requests request_row
        where request_row.sourcing_run_id=p_sourcing_run_id
          and request_row.generation=p_expected_generation) then 'loaded'
    else 'incomplete' end;
  flags_state:=case
    when not exists(select 1 from app.sourcing_signal_probes probe
        where probe.sourcing_run_id=p_sourcing_run_id
          and probe.generation=p_expected_generation) then 'not_requested'
    when exists(select 1 from app.sourcing_signal_probes probe
        where probe.sourcing_run_id=p_sourcing_run_id
          and probe.generation=p_expected_generation
          and probe.state<>'loaded') then 'incomplete'
    else 'loaded' end;
  events_available:=exists(select 1 from app.company_events);

  select pg_catalog.array_agg(chosen.id order by chosen.id) into selected_ids
  from (
    select result_row.id
    from app.sourcing_run_results result_row
    where result_row.sourcing_run_id=p_sourcing_run_id
      and result_row.eligibility='eligible'
      and (p_after_result_id is null or result_row.id>p_after_result_id)
      and not exists(select 1 from app.candidate_signal_evaluations signal_row
        where signal_row.sourcing_run_result_id=result_row.id
          and signal_row.signal_policy_id=policy_record.id)
      and private.find_person_suppression(company_record.id,result_row.person_id) is null
    order by result_row.id
    limit p_maximum_rows+1
  ) chosen;
  selected_ids:=coalesce(selected_ids,array[]::uuid[]);
  if pg_catalog.cardinality(selected_ids)>p_maximum_rows then
    selected_ids:=selected_ids[1:p_maximum_rows];
    next_id:=selected_ids[p_maximum_rows];
  end if;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'resultId',result_row.id,
    'profileSnapshotId',result_row.profile_snapshot_id,
    'profile',private.candidate_signal_profile(snapshot_row.profile_json),
    'employerFacts',case when p_include_employer_facts then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'providerCompanyId',facts.provider_company_id,
        'headcountTotal',facts.headcount_total,
        'headcountGrowth6mBp',facts.headcount_growth_6m_bp,
        'lastFundraiseOn',pg_catalog.to_char(facts.last_fundraise_on,'YYYY-MM-DD'),
        'acquisitionStatus',facts.acquisition_status
      ) order by facts.provider_company_id)
      from app.employer_facts facts
      where facts.provider='crust' and facts.provider_company_id in(
        select company_id.provider_company_id
        from private.candidate_signal_company_ids(snapshot_row.profile_json) company_id)
    ),'[]'::jsonb) end,
    'companyEvents',case when events_available then coalesce((
      select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'kind',bounded.kind,
        'eventDate',pg_catalog.to_char(bounded.event_date,'YYYY-MM-DD'),
        'providerCompanyId',bounded.provider_company_id,
        'normalizedCompanyName',bounded.normalized_company_name
      ) order by bounded.event_date desc,bounded.id)
      from (
        select event_row.* from app.company_events event_row
        where event_row.kind='layoff'
          and event_row.event_date between job.as_of_date_utc-400 and job.as_of_date_utc
          and (event_row.provider_company_id in(
              select company_id.provider_company_id
              from private.candidate_signal_company_ids(snapshot_row.profile_json) company_id)
            or event_row.normalized_company_name in(
              select company_name.normalized_company_name
              from private.candidate_signal_company_names(snapshot_row.profile_json) company_name))
        order by event_row.event_date desc,event_row.id
        limit 500
      ) bounded
    ),'[]'::jsonb) end,
    'retrievalFlags',pg_catalog.jsonb_build_object(
      'openToWork',private.candidate_signal_retrieval_flag(p_sourcing_run_id,
        p_expected_generation,'open_to_work',
        private.candidate_signal_provider_person_id(snapshot_row.profile_json)),
      'recentlyChangedJobs',private.candidate_signal_retrieval_flag(p_sourcing_run_id,
        p_expected_generation,'recently_changed_jobs',
        private.candidate_signal_provider_person_id(snapshot_row.profile_json)))
  ) order by result_row.id),'[]'::jsonb) into items_json
  from app.sourcing_run_results result_row
  join app.person_profile_snapshots snapshot_row
    on snapshot_row.id=result_row.profile_snapshot_id
    and snapshot_row.person_id=result_row.person_id
  where result_row.id=any(selected_ids);

  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready',
    'sourcingRunId',p_sourcing_run_id,
    'generation',p_expected_generation,
    'asOfDateUtc',pg_catalog.to_char(job.as_of_date_utc,'YYYY-MM-DD'),
    'roleTitle',role_record.title,
    'policy',pg_catalog.jsonb_build_object(
      'id',policy_record.id,'versionNumber',policy_record.version_number,
      'checksum',policy_record.policy_checksum,'content',policy_record.policy_json),
    'employerFacts',facts_state,
    'companyEvents',case when events_available then 'loaded' else 'unavailable' end,
    'retrievalFlags',flags_state,
    'items',items_json,
    'nextAfterResultId',next_id
  );
end
$function$;

-- Worker-only settlement of one computed chunk under the exact active policy.
-- The whole chunk is refused on any shape, arithmetic or ownership mismatch;
-- a Person suppressed since the read is skipped; an existing evaluation is
-- immutable and a replay writes nothing.
create function private.settle_candidate_signal_evaluations(p_payload jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare
  run_id_value uuid;
  generation_value bigint;
  correlation_value uuid;
  job app.sourcing_run_jobs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  policy_record app.candidate_signal_policies%rowtype;
  item record;
  result_record app.sourcing_run_results%rowtype;
  result_ids uuid[]:=array[]::uuid[];
  result_id_value uuid;
  snapshot_id_value uuid;
  inserted_count integer:=0;
  replayed_count integer:=0;
  skipped_count integer:=0;
  row_count_value integer;
begin
  begin
    if not private.enrichment_json_keys(p_payload,array[
        'correlationId','evaluations','expectedGeneration','policyChecksum',
        'policyId','schemaVersion','sourcingRunId'])
      or p_payload->'schemaVersion' is distinct from '1'::jsonb
      or pg_catalog.jsonb_typeof(p_payload->'sourcingRunId') is distinct from 'string'
      or pg_catalog.jsonb_typeof(p_payload->'correlationId') is distinct from 'string'
      or pg_catalog.jsonb_typeof(p_payload->'policyId') is distinct from 'string'
      or pg_catalog.jsonb_typeof(p_payload->'policyChecksum') is distinct from 'string'
      or not private.candidate_signal_json_integer(p_payload->'expectedGeneration',1,2147483647)
      or pg_catalog.jsonb_typeof(p_payload->'evaluations') is distinct from 'array'
      or pg_catalog.jsonb_array_length(p_payload->'evaluations') not between 1 and 50 then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
    end if;
    run_id_value:=(p_payload->>'sourcingRunId')::uuid;
    generation_value:=(p_payload->>'expectedGeneration')::bigint;
    correlation_value:=(p_payload->>'correlationId')::uuid;
    for item in select value from pg_catalog.jsonb_array_elements(p_payload->'evaluations') entry(value) loop
      if not private.enrichment_json_keys(item.value,array[
          'inputs','profileSnapshotId','receptivityScore','resultId',
          'signalCoverageBp','signals'])
        or pg_catalog.jsonb_typeof(item.value->'resultId') is distinct from 'string'
        or pg_catalog.jsonb_typeof(item.value->'profileSnapshotId') is distinct from 'string'
        or not private.candidate_signals_json_is_valid(item.value->'signals')
        or not private.candidate_signal_inputs_json_is_valid(item.value->'inputs')
        or not private.candidate_signal_json_integer(item.value->'receptivityScore',0,100)
        or not private.candidate_signal_json_integer(item.value->'signalCoverageBp',0,10000)
        or (item.value->>'signalCoverageBp')::integer
          <>private.candidate_signal_coverage_bp(item.value->'signals') then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
      end if;
      result_id_value:=(item.value->>'resultId')::uuid;
      snapshot_id_value:=(item.value->>'profileSnapshotId')::uuid;
      if result_id_value=any(result_ids) then
        return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
      end if;
      result_ids:=result_ids||result_id_value;
    end loop;
  exception when others then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
  end;

  select * into job from app.sourcing_run_jobs where sourcing_run_id=run_id_value;
  if job.job_run_id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','not_found');
  end if;
  select * into company_record from app.companies where id=job.company_id for share;
  select * into role_record from app.roles where id=job.role_id for share;
  select * into run_record from app.sourcing_runs where id=run_id_value for share;
  if run_record.id is null or run_record.status='cancelled'
    or job.work_generation<>generation_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale');
  end if;
  if company_record.id is null or role_record.id is null
    or company_record.status<>'active' or company_record.archived_at is not null
    or role_record.status<>'active' or role_record.archived_at is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','inactive');
  end if;
  select * into policy_record from app.candidate_signal_policies
  where id=p_payload->>'policyId' and activated_at is not null and retired_at is null
  for share;
  if policy_record.id is null or policy_record.policy_checksum<>p_payload->>'policyChecksum' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','policy_unavailable');
  end if;

  for item in select value from pg_catalog.jsonb_array_elements(p_payload->'evaluations') entry(value) loop
    select * into result_record from app.sourcing_run_results
    where id=(item.value->>'resultId')::uuid;
    if result_record.id is null or result_record.sourcing_run_id<>run_id_value
      or result_record.eligibility<>'eligible'
      or result_record.profile_snapshot_id<>(item.value->>'profileSnapshotId')::uuid
      or (item.value->>'receptivityScore')::integer
        <>private.candidate_signal_receptivity_score(item.value->'signals',policy_record.policy_json) then
      return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_input');
    end if;
  end loop;

  for item in select value from pg_catalog.jsonb_array_elements(p_payload->'evaluations') entry(value) loop
    select * into result_record from app.sourcing_run_results
    where id=(item.value->>'resultId')::uuid;
    if private.find_person_suppression(company_record.id,result_record.person_id) is not null then
      skipped_count:=skipped_count+1;
      continue;
    end if;
    insert into app.candidate_signal_evaluations(
      sourcing_run_result_id,sourcing_run_id,person_id,profile_snapshot_id,
      signal_policy_id,policy_checksum,signals_schema_version,as_of_date_utc,
      signals_json,receptivity_score,signal_coverage_bp,inputs_json,correlation_id
    ) values (
      result_record.id,run_id_value,result_record.person_id,
      result_record.profile_snapshot_id,policy_record.id,
      policy_record.policy_checksum,1,job.as_of_date_utc,item.value->'signals',
      (item.value->>'receptivityScore')::smallint,
      (item.value->>'signalCoverageBp')::integer,item.value->'inputs',
      correlation_value
    )
    on conflict(sourcing_run_result_id,signal_policy_id) do nothing;
    get diagnostics row_count_value=row_count;
    if row_count_value=1 then inserted_count:=inserted_count+1;
    else replayed_count:=replayed_count+1; end if;
  end loop;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','settled',
    'insertedCount',inserted_count,'replayedCount',replayed_count,
    'skippedCount',skipped_count);
end
$function$;

-- The A5-10 evaluation projection plus the policy-v2 enriched-evidence flag.
create or replace function private.sourcing_run_result_evaluation_json(
  p_sourcing_run_result_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  evaluation_record app.candidate_evaluations%rowtype;
  work_record app.sourcing_evaluation_work_items%rowtype;
  criteria_json jsonb;
  reason_evidence_json jsonb;
begin
  select evaluation_row.* into evaluation_record
  from app.candidate_evaluations evaluation_row
  where evaluation_row.sourcing_run_result_id=p_sourcing_run_result_id;
  if evaluation_record.id is null then
    select work_row.* into work_record
    from app.sourcing_evaluation_work_items work_row
    where work_row.sourcing_run_result_id=p_sourcing_run_result_id;
    if work_record.id is null then
      return pg_catalog.jsonb_build_object('outcome','not_applicable');
    end if;
    return pg_catalog.jsonb_build_object(
      'outcome',case when work_record.status in ('failed','cancelled') then 'failed'
        else 'pending' end,
      'workItemId',work_record.id,
      'workGeneration',work_record.work_generation,
      'workStatus',work_record.status,
      'failureCode',work_record.failure_code
    );
  end if;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'criterionId',criterion_row.criterion_key,
      'label',criterion_row.label,
      'description',criterion_row.description,
      'effect',projection.effect,
      'magnitude',projection.magnitude,
      'outcome',projection.outcome,
      'fulfillment',projection.fulfillment::text,
      'severity',projection.severity::text,
      'scoreContribution',projection.score_contribution::text,
      'explanation',projection.explanation,
      'evidence',coalesce((
        select pg_catalog.jsonb_agg(
          pg_catalog.jsonb_build_object(
            'fieldId',evidence.value->>'fieldId',
            'value',case
              when evidence.value->'value' is null
                or pg_catalog.jsonb_typeof(evidence.value->'value')='null'
                then null
              when pg_catalog.jsonb_typeof(evidence.value->'value')='string'
                then evidence.value->>'value'
              else (evidence.value->'value')::text
            end
          ) order by evidence.ordinality
        )
        from pg_catalog.jsonb_array_elements(projection.evidence_json)
          with ordinality evidence(value,ordinality)
      ),'[]'::jsonb)
    ) order by criterion_row.ordinal
  ),'[]'::jsonb) into criteria_json
  from app.criterion_evaluations projection
  join app.strategy_criteria criterion_row
    on criterion_row.id=projection.strategy_criterion_id
    and criterion_row.strategy_version_id=projection.strategy_version_id
  where projection.candidate_evaluation_id=evaluation_record.id;
  select coalesce(pg_catalog.jsonb_agg(
    pg_catalog.jsonb_build_object(
      'fieldId',evidence.value->>'fieldId',
      'value',case
        when evidence.value->'value' is null
          or pg_catalog.jsonb_typeof(evidence.value->'value')='null' then null
        when pg_catalog.jsonb_typeof(evidence.value->'value')='string'
          then evidence.value->>'value'
        else (evidence.value->'value')::text
      end
    ) order by evidence.ordinality
  ),'[]'::jsonb) into reason_evidence_json
  from pg_catalog.jsonb_array_elements(
    evaluation_record.ranking_reason_evidence_json
  ) with ordinality evidence(value,ordinality);
  return pg_catalog.jsonb_build_object(
    'outcome','available',
    'candidateEvaluationId',evaluation_record.id,
    'score',evaluation_record.score::text,
    'tier',evaluation_record.tier,
    'rankingReason',evaluation_record.ranking_reason,
    'rankingReasonEvidence',reason_evidence_json,
    'scoringPolicyVersion',evaluation_record.scoring_policy_version,
    'thresholdsVersion',evaluation_record.thresholds_version,
    'evidenceCoverage',evaluation_record.evidence_coverage::text,
    'hasLimitedEvidence',evaluation_record.has_limited_evidence,
    'allPositiveEvidenceUnknown',
      evaluation_record.all_positive_evidence_unknown,
    'manualReviewRequired',evaluation_record.manual_review_required,
    'needsEnrichedEvidence',evaluation_record.needs_enriched_evidence,
    'criteria',criteria_json,
    'createdAt',evaluation_record.created_at
  );
end
$function$;

drop function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer);

-- The A5-10 protected 50-row page with a closed sort, per-row receptivity and
-- Fit x Receptivity quadrant, and a whole-Run summary.
create function private.load_sourcing_run_results_page(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_sourcing_run_id uuid,
  p_page integer,
  p_sort text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  run_record app.sourcing_runs%rowtype;
  rows_json jsonb;
  summary_json jsonb;
  total_rows integer:=0;
  pool_size bigint;
begin
  if p_page is null or p_page<1 or p_page>1000000
    or p_sort is null or p_sort not in ('fit','receptivity','quadrant') then
    return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found');
  end if;
  if not exists(
    select 1 from app.members member_row
    where member_row.id=p_actor_member_id
      and member_row.auth_user_id=p_actor_auth_user_id
      and member_row.status='active'
  ) then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','forbidden'); end if;
  select role_row.* into role_record from app.roles role_row
  where role_row.id=p_role_id;
  if role_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  select company_row.* into company_record from app.companies company_row
  where company_row.id=role_record.company_id;
  if company_record.id is null then return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','not_found'); end if;
  if p_sourcing_run_id is null then
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.role_id=role_record.id
    order by run_row.run_number desc limit 1;
    if run_record.id is null then return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','no_runs'); end if;
  else
    select run_row.* into run_record from app.sourcing_runs run_row
    where run_row.id=p_sourcing_run_id and run_row.role_id=role_record.id;
    if run_record.id is null then return pg_catalog.jsonb_build_object(
      'schemaVersion',1,'outcome','not_found'); end if;
  end if;
  select receipt.provider_total_count into pool_size
  from app.sourcing_run_jobs detail_row
  join app.sourcing_search_receipts receipt
    on receipt.sourcing_run_id=detail_row.sourcing_run_id
    and receipt.generation=detail_row.work_generation
    and receipt.selected_for_ingestion
  where detail_row.sourcing_run_id=run_record.id
  order by receipt.observed_at desc,receipt.id
  limit 1;
  with candidate_rows as (
    select result_row.id,0 is_conflict,
      case
        when evaluation_row.tier=1 then 0
        when evaluation_row.tier=2 then 1
        when evaluation_row.manual_review_required
          or evaluation_row.has_limited_evidence then 2
        when evaluation_row.tier=3 then 3
        when result_row.eligibility='eligible' then 4
        else 5
      end sort_group,
      evaluation_row.score sort_score,result_row.provider_rank sort_rank,
      signal.receptivity_score::integer receptivity,
      quadrant.value quadrant,
      case quadrant.value
        when 'strong_fit_likely_to_move' then 0
        when 'strong_fit_less_likely' then 1
        when 'weaker_fit_likely_to_move' then 2
        when 'weaker_fit_less_likely' then 3
        else 4
      end quadrant_rank,
      evaluation_row.id evaluation_id,
      evaluation_row.evidence_coverage,
      coalesce(evaluation_row.needs_enriched_evidence,false) needs_enriched,
      signal.id signal_id,
      signal.signal_coverage_bp,
      pg_catalog.jsonb_build_object(
        'kind','candidate',
        'id',result_row.id,
        'personId',result_row.person_id,
        'profileSnapshotId',result_row.profile_snapshot_id,
        'candidacyId',result_row.candidacy_id,
        'providerRank',result_row.provider_rank,
        'display',pg_catalog.jsonb_build_object(
          'fullName',snapshot.full_name,
          'headline',snapshot.current_headline,
          'currentCompanyName',snapshot.current_company_name,
          'currentTitle',snapshot.current_title,
          'location',coalesce(
            snapshot.profile_json#>>'{location,raw,value}',
            snapshot.country_code
          )
        ),
        'profileSnapshot',snapshot.profile_json,
        'eligibility',result_row.eligibility,
        'exclusionReason',result_row.exclusion_reason,
        'reviewDisposition',result_row.review_disposition,
        'currentReviewability',case
          when suppression.id is not null then 'suppressed'
          when result_row.eligibility='eligible' then 'reviewable'
          else 'not_reviewable' end,
        'currentSuppression',case when suppression.id is null then null
          else pg_catalog.jsonb_build_object('suppressionId',suppression.id) end,
        'recentContact',case when safety.recent_contact_message_id is null
          then null else pg_catalog.jsonb_build_object(
            'contactSafetyCheckId',safety.id,
            'messageId',message_row.id,
            'otherRoleId',message_row.role_id,
            'channel',message_row.channel,
            'sentAt',message_row.sent_at,
            'checkedAt',safety.checked_at,
            'windowDays',safety.contact_window_days,
            'expectedStateToken',private.sourcing_surface_state_token(
              result_row.id,safety.id
            )
          ) end,
        'evaluation',private.sourcing_run_result_evaluation_json(result_row.id),
        'quadrant',quadrant.value,
        'signals',case when signal.id is null then null
          else pg_catalog.jsonb_build_object(
            'policyId',signal.signal_policy_id,
            'receptivityScore',signal.receptivity_score,
            'signalCoverageBp',signal.signal_coverage_bp,
            'flags',signal.signals_json->'flags',
            'measures',signal.signals_json->'measures',
            'inputs',signal.inputs_json
          ) end
      ) row_json
    from app.sourcing_run_results result_row
    join app.person_profile_snapshots snapshot
      on snapshot.id=result_row.profile_snapshot_id
      and snapshot.person_id=result_row.person_id
    left join app.candidate_evaluations evaluation_row
      on evaluation_row.sourcing_run_result_id=result_row.id
    left join app.contact_safety_checks safety
      on safety.id=result_row.contact_safety_check_id
      and safety.sourcing_run_result_id=result_row.id
    left join app.messages message_row
      on message_row.id=safety.recent_contact_message_id
    left join lateral (
      select suppression_row.id
      from app.company_suppressions suppression_row
      where suppression_row.id=private.find_person_suppression(
        company_record.id,result_row.person_id
      )
    ) suppression on true
    left join lateral (
      select signal_row.id,signal_row.signal_policy_id,
        signal_row.receptivity_score,signal_row.signal_coverage_bp,
        signal_row.signals_json,signal_row.inputs_json,policy_row.policy_json
      from app.candidate_signal_evaluations signal_row
      join app.candidate_signal_policies policy_row
        on policy_row.id=signal_row.signal_policy_id
      where signal_row.sourcing_run_result_id=result_row.id
        and result_row.eligibility='eligible'
      order by policy_row.version_number desc
      limit 1
    ) signal on true
    cross join lateral (
      select case
        when evaluation_row.id is null or signal.id is null then 'unscored'
        when exists(
          select 1 from pg_catalog.jsonb_array_elements_text(
            signal.policy_json#>'{quadrant,strongFitTiers}'
          ) tier(value)
          where tier.value::integer=evaluation_row.tier
        ) then case
          when signal.receptivity_score>=(
            signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
          then 'strong_fit_likely_to_move' else 'strong_fit_less_likely' end
        when signal.receptivity_score>=(
          signal.policy_json#>>'{quadrant,likelyToMoveMinimumScore}')::integer
        then 'weaker_fit_likely_to_move'
        else 'weaker_fit_less_likely'
      end value
    ) quadrant
    where result_row.sourcing_run_id=run_record.id
  ), identity_conflicts as (
    select conflict.id,1 is_conflict,6 sort_group,null::numeric sort_score,
      conflict.provider_ordinal+1 sort_rank,null::integer receptivity,
      'unscored'::text quadrant,5 quadrant_rank,null::uuid evaluation_id,
      null::numeric evidence_coverage,false needs_enriched,null::uuid signal_id,
      null::integer signal_coverage_bp,
      pg_catalog.jsonb_build_object(
        'kind','identity_conflict',
        'id',conflict.id,
        'providerOrdinal',conflict.provider_ordinal,
        'displayName',conflict.display_name
      ) row_json
    from (
      select receipt_row.id,receipt_row.provider_ordinal,
        case
          when private.sourcing_search_profile_record_valid(
              receipt_row.profile_json
            )
            and pg_catalog.jsonb_typeof(
              receipt_row.profile_json#>'{snapshot,fullName,value}'
            )='string'
          then receipt_row.profile_json#>>'{snapshot,fullName,value}'
          else null
        end display_name
      from app.sourcing_run_jobs detail_row
      join app.sourcing_search_receipts receipt
        on receipt.sourcing_run_id=detail_row.sourcing_run_id
        and receipt.generation=detail_row.work_generation
        and receipt.selected_for_ingestion
      join app.sourcing_search_receipt_rows receipt_row
        on receipt_row.receipt_id=receipt.id
      where detail_row.sourcing_run_id=run_record.id
        and receipt_row.state='quarantined'
        and receipt_row.quarantine_reason='identity_conflict'
      union all
      select quarantine_row.id,quarantine_row.provider_ordinal,null::text
      from app.sourcing_run_jobs detail_row
      join app.sourcing_search_receipts receipt
        on receipt.sourcing_run_id=detail_row.sourcing_run_id
        and receipt.generation=detail_row.work_generation
        and receipt.selected_for_ingestion
      join app.sourcing_search_quarantines quarantine_row
        on quarantine_row.receipt_id=receipt.id
      where detail_row.sourcing_run_id=run_record.id
        and quarantine_row.reason='identity_conflict'
    ) conflict
  ), all_rows as (
    select * from candidate_rows
    union all
    select * from identity_conflicts
  ), ordered_rows as (
    select all_rows.*,pg_catalog.row_number() over(order by
      all_rows.is_conflict,
      case when p_sort='quadrant' then all_rows.quadrant_rank else 0 end,
      case when p_sort='receptivity'
        then (all_rows.receptivity is null)::integer else 0 end,
      case when p_sort='receptivity' then all_rows.receptivity end
        desc nulls last,
      case when p_sort='quadrant' then all_rows.sort_score end
        desc nulls last,
      case when p_sort='quadrant' then all_rows.receptivity end
        desc nulls last,
      all_rows.sort_group,all_rows.sort_score desc nulls last,
      all_rows.sort_rank nulls last,all_rows.id
    ) position
    from all_rows
  )
  select
    (select pg_catalog.count(*)::integer from all_rows),
    coalesce((
      select pg_catalog.jsonb_agg(page_rows.row_json order by page_rows.position)
      from ordered_rows page_rows
      where page_rows.position>(p_page-1)*50
        and page_rows.position<=p_page*50
    ),'[]'::jsonb),
    (
      select pg_catalog.jsonb_build_object(
        'poolSize',pool_size,
        'candidateCount',pg_catalog.count(*)::integer,
        'evaluatedCount',pg_catalog.count(summary_row.evaluation_id)::integer,
        'medianEvidenceCoverage',(pg_catalog.percentile_disc(0.5) within group (
          order by summary_row.evidence_coverage))::text,
        'needsEnrichedEvidenceCount',pg_catalog.count(*) filter (
          where summary_row.needs_enriched)::integer,
        'signalsComputedCount',pg_catalog.count(summary_row.signal_id)::integer,
        'medianSignalCoverageBp',pg_catalog.percentile_disc(0.5) within group (
          order by summary_row.signal_coverage_bp),
        'quadrantCounts',pg_catalog.jsonb_build_object(
          'strong_fit_likely_to_move',pg_catalog.count(*) filter (
            where summary_row.quadrant='strong_fit_likely_to_move')::integer,
          'strong_fit_less_likely',pg_catalog.count(*) filter (
            where summary_row.quadrant='strong_fit_less_likely')::integer,
          'weaker_fit_likely_to_move',pg_catalog.count(*) filter (
            where summary_row.quadrant='weaker_fit_likely_to_move')::integer,
          'weaker_fit_less_likely',pg_catalog.count(*) filter (
            where summary_row.quadrant='weaker_fit_less_likely')::integer,
          'unscored',pg_catalog.count(*) filter (
            where summary_row.quadrant='unscored')::integer
        )
      )
      from candidate_rows summary_row
    )
  into total_rows,rows_json,summary_json;
  return pg_catalog.jsonb_build_object(
    'schemaVersion',1,'outcome','ready','page',
    pg_catalog.jsonb_build_object(
      'schemaVersion',1,
      'sort',p_sort,
      'summary',summary_json,
      'company',pg_catalog.jsonb_build_object(
        'id',company_record.id,'name',company_record.name
      ),
      'role',pg_catalog.jsonb_build_object(
        'id',role_record.id,'title',role_record.title
      ),
      'run',pg_catalog.jsonb_build_object(
        'id',run_record.id,
        'runNumber',run_record.run_number,
        'source',run_record.source,
        'status',run_record.status,
        'requestedBatchSize',run_record.requested_batch_size,
        'strategyVersionId',run_record.strategy_version_id,
        'roleBrainVersionId',run_record.role_brain_version_id,
        'companyBrainVersionId',run_record.company_brain_version_id,
        'completionRevision',run_record.completion_revision,
        'failureCode',run_record.failure_code,
        'createdAt',run_record.created_at,
        'startedAt',run_record.started_at,
        'completedAt',run_record.completed_at,
        'isLatest',not exists(
          select 1 from app.sourcing_runs newer
          where newer.role_id=run_record.role_id
            and newer.run_number>run_record.run_number
        ),
        'provenance',pg_catalog.jsonb_build_object(
          'strategyCurrent',exists(
            select 1 from app.strategy_versions version_row
            join app.strategies strategy_row
              on strategy_row.id=version_row.strategy_id
            where version_row.id=run_record.strategy_version_id
              and strategy_row.current_version_id=version_row.id
          ),
          'roleBrainCurrent',exists(
            select 1 from app.role_brain_versions version_row
            join app.role_brains brain_row
              on brain_row.id=version_row.role_brain_id
            where version_row.id=run_record.role_brain_version_id
              and brain_row.current_version_id=version_row.id
          ),
          'companyBrainCurrent',case
            when run_record.company_brain_version_id is null then false
            else exists(
              select 1 from app.company_brain_versions version_row
              join app.company_brains brain_row
                on brain_row.id=version_row.company_brain_id
              where version_row.id=run_record.company_brain_version_id
                and brain_row.current_version_id=version_row.id
            ) end
        )
      ),
      'page',pg_catalog.jsonb_build_object(
        'number',p_page,'size',50,'totalRows',total_rows,
        'totalPages',case when total_rows=0 then 0
          else (total_rows+49)/50 end
      ),
      'rows',rows_json
    )
  );
end
$function$;

comment on table app.candidate_signal_policies is
  'Immutable, checksummed receptivity signal policies (weights, thresholds, quadrant floor). Exactly one is active.';
comment on table app.candidate_signal_evaluations is
  'Immutable per-result receptivity signals computed deterministically under one policy. Holds closed signal outcomes and tenure spans, never person data.';
comment on function private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid) is
  'Worker-only bounded signal input read: professional employment projection, company facts, attributed layoff events and probe flags, with suppression rechecked.';
comment on function private.settle_candidate_signal_evaluations(jsonb) is
  'Worker-only settlement of one computed signal chunk under the exact active policy; recomputes score and coverage and never rewrites an evaluation.';
comment on function private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text) is
  'A5-10/A5-18 active-Member protected 50-row page with fit, receptivity or quadrant order and a Run summary; null Run means latest.';

alter table app.candidate_signal_policies enable row level security;
alter table app.candidate_signal_evaluations enable row level security;
revoke all privileges on table app.candidate_signal_policies,app.candidate_signal_evaluations
from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,
  provena_web,provena_worker,provena_backup;
grant select on table app.candidate_signal_policies,app.candidate_signal_evaluations
to provena_backup;
create policy candidate_signal_policies_backup_select on app.candidate_signal_policies
  as permissive for select to provena_backup using (true);
create policy candidate_signal_evaluations_backup_select on app.candidate_signal_evaluations
  as permissive for select to provena_backup using (true);

revoke all privileges on function
  private.candidate_signal_flag_keys(),
  private.candidate_signal_json_integer(jsonb,integer,integer),
  private.candidate_signal_policy_content_is_valid(jsonb),
  private.candidate_signals_json_is_valid(jsonb),
  private.candidate_signal_inputs_json_is_valid(jsonb),
  private.candidate_signal_coverage_bp(jsonb),
  private.candidate_signal_receptivity_score(jsonb,jsonb),
  private.protect_candidate_signal_policy(),
  private.candidate_signal_profile(jsonb),
  private.candidate_signal_company_ids(jsonb),
  private.candidate_signal_company_names(jsonb),
  private.candidate_signal_provider_person_id(jsonb),
  private.candidate_signal_retrieval_flag(uuid,bigint,text,bigint),
  private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid),
  private.settle_candidate_signal_evaluations(jsonb),
  private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)
from public,anon,authenticated,service_role,authenticator,
  supabase_auth_admin,provena_web,provena_worker,provena_backup;

grant execute on function
  private.load_candidate_signal_inputs(uuid,bigint,uuid,integer,boolean,uuid),
  private.settle_candidate_signal_evaluations(jsonb)
to provena_worker;
grant execute on function
  private.load_sourcing_run_results_page(uuid,uuid,uuid,uuid,integer,text)
to provena_web;

reset search_path;
reset role;
commit;
