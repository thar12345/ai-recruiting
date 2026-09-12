-- A5-18: open-to-work and recently-changed-jobs retrieval probes. Both flags are
-- Search filters the account never returns as fields, so a probe re-asks, for
-- already accepted identities, which of them match one flag. Nothing here
-- calls a provider; the worker dispatches only after admission commits
-- `calling`.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision,minimum_runtime_revision,release_sha)
values('20260911171000','20260908022000',null);

-- A probe attempt names its Run only through work_id. Run Search accounting,
-- replacement and reconciliation select attempts by sourcing_run_id and the
-- search endpoint, so a probe must never populate that column.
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
      and import_row_id is null and strategy_pool_probe_id is null) or
    (work_kind = 'signal_probe' and endpoint = 'search'
      and sourcing_run_id is null and import_row_id is null
      and strategy_pool_probe_id is null
      and request_cardinality between 1 and 100
      and max_credits_milli = 30 * request_cardinality)) is true),
  drop constraint sourcing_provider_attempts_number_check,
  add constraint sourcing_provider_attempts_number_check check((
    (work_kind not in ('employer_facts','signal_probe') and attempt_number between 1 and 2) or
    (work_kind in ('employer_facts','signal_probe') and attempt_number between 1 and 64)) is true);

-- Five hundred identities per flag at 30 milli-credits each is the reviewed
-- maximum; the ceiling is pinned per Run and existing Runs receive it too.
alter table app.sourcing_run_jobs
  add column signal_probe_maximum_milli_credits bigint not null default 30000,
  add constraint sourcing_run_jobs_signal_probe_ceiling_check
    check(signal_probe_maximum_milli_credits between 0 and 30000);

do $patch$
declare definition text; marker text;
begin
  definition:=pg_catalog.pg_get_functiondef('private.protect_sourcing_run_job()'::regprocedure);
  foreach marker in array array['new.employer_facts_maximum_milli_credits,',
    'old.employer_facts_maximum_milli_credits,'] loop
    if (pg_catalog.length(definition)-pg_catalog.length(pg_catalog.replace(definition,marker,'')))
      <>pg_catalog.length(marker) then
      raise exception 'Sourcing Run job signal probe pin marker mismatch';
    end if;
    definition:=pg_catalog.replace(definition,marker,
      marker||pg_catalog.left(marker,4)||'signal_probe_maximum_milli_credits,');
  end loop;
  execute definition;
end
$patch$;

-- An ascending, unique, one-dimensional list of provider person identities.
create function private.sourcing_signal_probe_ids_valid(
  p_ids bigint[],p_minimum integer,p_maximum integer
)
returns boolean language sql immutable parallel safe set search_path='' as $function$
  select coalesce(
    p_ids is not null
    and pg_catalog.cardinality(p_ids) between p_minimum and p_maximum
    and (pg_catalog.cardinality(p_ids)=0 or (pg_catalog.array_ndims(p_ids)=1
      and pg_catalog.array_lower(p_ids,1)=1))
    and not exists(
      select 1 from pg_catalog.unnest(p_ids) with ordinality entry(value,position)
      where entry.value is null
        or entry.value not between 1 and 9007199254740991
        or (entry.position>1 and entry.value<=p_ids[entry.position-1])),
    false)
$function$;

create table app.sourcing_signal_probes (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null references app.sourcing_runs(id) on delete restrict,
  generation bigint not null,
  flag text not null,
  chunk_ordinal integer not null,
  provider_person_ids bigint[] not null,
  state text not null,
  matched_provider_person_ids bigint[],
  attempt_id uuid references app.sourcing_provider_attempts(id) on delete restrict,
  error_code text,
  correlation_id uuid not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  completed_at timestamptz,
  constraint sourcing_signal_probes_run_flag_chunk_key
    unique(sourcing_run_id,generation,flag,chunk_ordinal),
  constraint sourcing_signal_probes_values_check check((
    generation between 1 and 9007199254740991
    and flag in ('open_to_work','recently_changed_jobs')
    and chunk_ordinal between 0 and 4
    and private.sourcing_signal_probe_ids_valid(provider_person_ids,1,100)
    and (error_code is null or error_code ~ '^[a-z][a-z0-9_]{0,79}$')
    and updated_at>=created_at
    and (completed_at is null or completed_at>=created_at)) is true),
  constraint sourcing_signal_probes_state_check check((
    (state='pending' and attempt_id is null and completed_at is null
      and error_code is null and matched_provider_person_ids is null) or
    (state='skipped_budget' and attempt_id is null and completed_at is not null
      and error_code is null and matched_provider_person_ids is null) or
    (state='calling' and attempt_id is not null and completed_at is null
      and error_code is null and matched_provider_person_ids is null) or
    (state='loaded' and attempt_id is not null and completed_at is not null
      and error_code is null
      and private.sourcing_signal_probe_ids_valid(matched_provider_person_ids,0,100)
      and matched_provider_person_ids <@ provider_person_ids) or
    (state='unknown' and attempt_id is not null and completed_at is not null
      and error_code is not null and matched_provider_person_ids is null) or
    (state='failed' and completed_at is not null and error_code is not null
      and matched_provider_person_ids is null)) is true)
);
create index sourcing_signal_probes_work_idx
  on app.sourcing_signal_probes(sourcing_run_id,generation,state,flag,chunk_ordinal);
create index sourcing_signal_probes_attempt_idx on app.sourcing_signal_probes(attempt_id)
  where attempt_id is not null;

-- The provider identity of a stored snapshot, or null when it is not a
-- present integer.
create function private.sourcing_signal_probe_person_id(p_profile jsonb)
returns bigint language plpgsql immutable set search_path='' as $function$
declare value_number numeric;
begin
  if p_profile#>>'{providerPersonId,availability}' is distinct from 'present'
    or pg_catalog.jsonb_typeof(p_profile#>'{providerPersonId,value}') is distinct from 'number'
  then return null; end if;
  value_number:=(p_profile#>>'{providerPersonId,value}')::numeric;
  if value_number<>pg_catalog.trunc(value_number) or value_number not between 1 and 9007199254740991
  then return null; end if;
  return value_number::bigint;
exception when data_exception then return null;
end
$function$;

create function private.sourcing_signal_probe_counts(p_sourcing_run_id uuid,p_generation bigint)
returns jsonb language sql stable security definer set search_path='' as $function$
  select pg_catalog.jsonb_build_object(
    'probeCount',pg_catalog.count(*),
    'pendingCount',pg_catalog.count(*) filter(where state in('pending','calling')),
    'loadedCount',pg_catalog.count(*) filter(where state='loaded'),
    'failedCount',pg_catalog.count(*) filter(where state in('failed','unknown')),
    'skippedBudgetCount',pg_catalog.count(*) filter(where state='skipped_budget'),
    'requestedIdCount',coalesce(pg_catalog.sum(pg_catalog.cardinality(provider_person_ids)),0)::bigint,
    'matchedIdCount',coalesce(pg_catalog.sum(pg_catalog.cardinality(matched_provider_person_ids)),0)::bigint)
  from app.sourcing_signal_probes
  where sourcing_run_id=p_sourcing_run_id and generation=p_generation
$function$;

-- Registration freezes, per flag, ascending chunks of at most one hundred
-- identities of eligible, currently unsuppressed results. It is replay-safe.
create function private.register_sourcing_signal_probes(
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
  if exists(select 1 from app.sourcing_signal_probes where sourcing_run_id=p_sourcing_run_id
    and generation=p_expected_generation) then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','replayed',
      'counts',private.sourcing_signal_probe_counts(p_sourcing_run_id,p_expected_generation));
  end if;
  now_value:=pg_catalog.clock_timestamp();
  insert into app.sourcing_signal_probes(sourcing_run_id,generation,flag,chunk_ordinal,
    provider_person_ids,state,correlation_id,created_at,updated_at)
  select p_sourcing_run_id,p_expected_generation,flag.value,chunked.chunk_ordinal,
    chunked.ids,'pending',p_correlation_id,now_value,now_value
  from (
    select ((ranked.position-1)/100)::integer as chunk_ordinal,
      pg_catalog.array_agg(ranked.person_id order by ranked.person_id) as ids
    from (
      select candidate.person_id,
        pg_catalog.row_number() over(order by candidate.person_id) as position
      from (
        select distinct private.sourcing_signal_probe_person_id(snapshot_row.profile_json) as person_id
        from app.sourcing_run_results result_row
        join app.person_profile_snapshots snapshot_row
          on snapshot_row.id=result_row.profile_snapshot_id
          and snapshot_row.person_id=result_row.person_id
        where result_row.sourcing_run_id=p_sourcing_run_id
          and result_row.eligibility='eligible'
          and private.find_person_suppression(company_row.id,result_row.person_id) is null
      ) candidate
      where candidate.person_id is not null
    ) ranked
    group by 1
  ) chunked
  cross join pg_catalog.unnest(array['open_to_work','recently_changed_jobs']::text[]) flag(value)
  where chunked.chunk_ordinal<5;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','registered',
    'counts',private.sourcing_signal_probe_counts(p_sourcing_run_id,p_expected_generation));
end
$function$;

create function private.release_sourcing_signal_probe_calling_attempt(
  p_attempt app.sourcing_provider_attempts,p_now timestamptz
)
returns void language plpgsql volatile security definer set search_path='' as $function$
begin
  update app.sourcing_provider_attempts set state='unknown',completed_at=p_now,updated_at=p_now,
    usage_outcome='unknown',credits_used_milli=null,error_code='provider_call_ambiguous'
  where id=p_attempt.id and state='calling';
  perform private.mark_provider_effect_ambiguous('provider_effect:crust',
    'v1|signal_probe|'||p_attempt.id::text,'provider_call_ambiguous');
  update app.sourcing_signal_probes set state='unknown',error_code='provider_call_ambiguous',
    completed_at=p_now,updated_at=p_now
  where attempt_id=p_attempt.id and state='calling';
  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=p_now
  where endpoint='search' and attempt_id=p_attempt.id and permit_id=p_attempt.permit_id;
end
$function$;

-- Admission reserves and marks one bounded Search committed before HTTP. It
-- shares the search endpoint permit and the token gate with Runs and imports.
-- An expired `calling` attempt becomes terminal unknown; it is never re-sent.
create function private.admit_sourcing_signal_probe_call(
  p_sourcing_run_id uuid,p_expected_generation bigint,p_correlation_id uuid
)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare job app.sourcing_run_jobs%rowtype; run_record app.sourcing_runs%rowtype;
  role_row app.roles%rowtype; company_row app.companies%rowtype;
  connection app.provider_connections%rowtype; gate app.sourcing_endpoint_call_gates%rowtype;
  stale_attempt app.sourcing_provider_attempts%rowtype; live_attempt app.sourcing_provider_attempts%rowtype;
  probe_row app.sourcing_signal_probes%rowtype;
  proof jsonb; token_result jsonb; effect record; now_value timestamptz; wait_until timestamptz;
  reserved_total bigint; max_credits bigint; next_attempt integer; request_hash_value text;
  token_limit numeric; spacing_ms numeric;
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

  perform private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(attempt_id_value,'search',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  now_value:=pg_catalog.clock_timestamp();
  for stale_attempt in select * from app.sourcing_provider_attempts
    where work_kind='signal_probe' and work_id=p_sourcing_run_id and state='calling'
      and lease_expires_at<=now_value order by attempt_number for update
  loop
    perform private.release_sourcing_signal_probe_calling_attempt(stale_attempt,now_value);
  end loop;
  select * into live_attempt from app.sourcing_provider_attempts
    where work_kind='signal_probe' and work_id=p_sourcing_run_id and state='calling'
    order by attempt_number desc limit 1;
  if live_attempt.id is not null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from live_attempt.lease_expires_at-now_value)*1000)::bigint+1000)));
  end if;

  select * into probe_row from app.sourcing_signal_probes
    where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and state='pending'
    order by flag,chunk_ordinal limit 1 for update;
  if probe_row.id is null then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','complete',
      'counts',private.sourcing_signal_probe_counts(p_sourcing_run_id,p_expected_generation));
  end if;

  select coalesce(pg_catalog.sum(max_credits_milli),0),coalesce(pg_catalog.max(attempt_number),0)+1
  into reserved_total,next_attempt
  from app.sourcing_provider_attempts where work_kind='signal_probe' and work_id=p_sourcing_run_id;
  max_credits:=30*pg_catalog.cardinality(probe_row.provider_person_ids);
  if job.signal_probe_maximum_milli_credits-reserved_total<max_credits then
    update app.sourcing_signal_probes set state='skipped_budget',completed_at=now_value,updated_at=now_value
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and state='pending';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','budget_exhausted',
      'counts',private.sourcing_signal_probe_counts(p_sourcing_run_id,p_expected_generation));
  end if;
  if next_attempt>64 then
    update app.sourcing_signal_probes set state='failed',error_code='attempt_limit',
      completed_at=now_value,updated_at=now_value
      where sourcing_run_id=p_sourcing_run_id and generation=p_expected_generation and state='pending';
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','attempt_limit',
      'counts',private.sourcing_signal_probe_counts(p_sourcing_run_id,p_expected_generation));
  end if;

  proof:=private.sourcing_search_admission_proof(connection.config_json->'sourcingSearchAdmissionV1',now_value);
  if connection.id is null or connection.status='revoked' or proof is null
    or connection.config_json ? 'contactEnrichmentBillingV1'
    or connection.config_json ? 'sourcingSearchBillingV1'
    or connection.last_error_code='provider_discovery_billed'
    or (proof->'creditsRemaining'<>'null'::jsonb and (proof->>'creditsRemaining')::numeric*1000<max_credits)
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','capability_unavailable'); end if;
  select * into gate from app.sourcing_endpoint_call_gates where endpoint='search';
  wait_until:=greatest(gate.next_allowed_at,gate.cooldown_until,
    case when gate.permit_id is not null then gate.expires_at end);
  if gate.permit_id is not null or wait_until>now_value then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',
      least(125000,greatest(1000,pg_catalog.ceil(extract(epoch from wait_until-now_value)*1000)::bigint)));
  end if;
  token_limit:=case when proof->'tokenLimitRpm'<>'null'::jsonb then (proof->>'tokenLimitRpm')::numeric end;
  token_result:=private.admit_crust_token_rate(attempt_id_value,'search',token_limit,true);
  if token_result->>'outcome'<>'admitted' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','wait','retryAfterMs',2000); end if;
  spacing_ms:=greatest(2000,pg_catalog.ceil(60000/(proof->>'rateLimitRpm')::numeric));

  request_hash_value:=private.strategy_sha256(private.strategy_canonical_json(pg_catalog.jsonb_build_object(
    'flag',probe_row.flag,'providerPersonIds',pg_catalog.to_jsonb(probe_row.provider_person_ids),
    'schemaVersion',1)));
  insert into app.sourcing_provider_attempts(
    id,provider_connection_id,provider,endpoint,work_kind,work_id,sourcing_run_id,generation,
    attempt_number,idempotency_key,request_hash,request_cardinality,max_credits_milli,
    state,claim_token,permit_id,lease_expires_at,created_at,updated_at
  ) values(attempt_id_value,connection.id,'crust','search','signal_probe',p_sourcing_run_id,null,
    p_expected_generation,next_attempt,
    'signal-probe:'||p_sourcing_run_id::text||':'||p_expected_generation::text||':'||next_attempt::text,
    request_hash_value,pg_catalog.cardinality(probe_row.provider_person_ids),max_credits,'reserved',
    claim_token_value,permit_id_value,now_value+interval '2 minutes',now_value,now_value);
  select * into effect from private.claim_provider_effect('provider_effect:crust',
    'v1|signal_probe|'||attempt_id_value::text,'v1|signal_probe|'||attempt_id_value::text,120);
  if effect.outcome<>'claimed' then
    raise exception using errcode='55000',message='Signal probe effect unavailable.'; end if;
  update app.sourcing_endpoint_call_gates set permit_id=permit_id_value,attempt_id=attempt_id_value,
    work_id=p_sourcing_run_id,generation=p_expected_generation,claim_token=claim_token_value,
    acquired_at=now_value,expires_at=now_value+interval '60 seconds',
    next_allowed_at=now_value+spacing_ms*interval '1 millisecond'
  where endpoint='search';
  update app.sourcing_provider_attempts set state='calling',possible_dispatch_at=now_value,updated_at=now_value
    where id=attempt_id_value;
  update app.sourcing_signal_probes set state='calling',attempt_id=attempt_id_value,updated_at=now_value
    where id=probe_row.id;
  return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','calling','attemptId',attempt_id_value,
    'claimToken',claim_token_value,'flag',probe_row.flag,
    'providerPersonIds',pg_catalog.to_jsonb(probe_row.provider_person_ids),
    'requestHash',request_hash_value,'maxCreditsMilli',max_credits,
    'leaseExpiresAt',private.enrichment_timestamp(now_value+interval '2 minutes'));
end
$function$;

create function private.settle_sourcing_signal_probe_call(p_attempt_id uuid,p_claim_token uuid,p_result jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' as $function$
declare attempt app.sourcing_provider_attempts%rowtype; connection app.provider_connections%rowtype;
  probe_row app.sourcing_signal_probes%rowtype;
  now_value timestamptz; outcome_value text; dispatched boolean; error_value text; credits bigint;
  retry_ms bigint; state_value text; usage_value text; matched bigint[]:=array[]::bigint[];
  entry jsonb; entry_value numeric; matched_valid boolean:=true;
begin
  if p_attempt_id is null or p_claim_token is null
    or not private.enrichment_json_keys(p_result,array['outcome','dispatched','errorCode','creditsUsedMilli',
      'providerRequestId','retryAfterMs','responseChecksum','matchedProviderPersonIds'])
    or p_result->>'outcome' not in('accepted','failed','ambiguous')
    or pg_catalog.jsonb_typeof(p_result->'dispatched')<>'boolean'
    or pg_catalog.jsonb_typeof(p_result->'matchedProviderPersonIds')<>'array'
    or pg_catalog.jsonb_array_length(p_result->'matchedProviderPersonIds')>100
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
    or (outcome_value<>'accepted' and (error_value is null
      or pg_catalog.jsonb_array_length(p_result->'matchedProviderPersonIds')<>0))
    or (outcome_value='ambiguous' and (not dispatched or error_value not in('provider_timeout','provider_unavailable')))
  then return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','invalid_result'); end if;

  perform private.lock_sourcing_endpoint_permit('search');
  perform private.admit_crust_token_rate(p_attempt_id,'search',null,false);
  select * into connection from app.provider_connections
    where provider='crust' and scope_type='global' and scope_key='global' for update;
  select * into attempt from app.sourcing_provider_attempts
    where id=p_attempt_id and work_kind='signal_probe' and endpoint='search' for update;
  if attempt.id is null or attempt.claim_token<>p_claim_token then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','stale'); end if;
  if attempt.state<>'calling' then
    return pg_catalog.jsonb_build_object('schemaVersion',1,'outcome','already_settled'); end if;
  select * into probe_row from app.sourcing_signal_probes
    where attempt_id=attempt.id and state='calling' for update;
  now_value:=pg_catalog.clock_timestamp();

  if outcome_value='accepted' then
    for entry in select value from pg_catalog.jsonb_array_elements(p_result->'matchedProviderPersonIds') loop
      if pg_catalog.jsonb_typeof(entry)<>'number' then matched_valid:=false; exit; end if;
      entry_value:=(entry#>>'{}')::numeric;
      if entry_value<>pg_catalog.trunc(entry_value) or entry_value not between 1 and 9007199254740991
        or probe_row.id is null or not (entry_value::bigint=any(probe_row.provider_person_ids))
        or entry_value::bigint=any(matched) then
        matched_valid:=false; exit;
      end if;
      matched:=matched||entry_value::bigint;
    end loop;
    if not matched_valid or probe_row.id is null then
      outcome_value:='failed'; error_value:='provider_response_malformed'; matched:=array[]::bigint[];
    else
      matched:=coalesce((select pg_catalog.array_agg(value order by value)
        from pg_catalog.unnest(matched) matched_entry(value)),array[]::bigint[]);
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
    update app.sourcing_signal_probes set state='loaded',matched_provider_person_ids=matched,
      completed_at=now_value,updated_at=now_value
    where id=probe_row.id;
    perform private.complete_provider_effect('provider_effect:crust','v1|signal_probe|'||attempt.id::text,
      p_result->>'providerRequestId','signal_probe_call');
  elsif state_value='unknown' then
    update app.sourcing_signal_probes set state='unknown',error_code='provider_call_ambiguous',
      completed_at=now_value,updated_at=now_value
    where attempt_id=attempt.id and state='calling';
    perform private.mark_provider_effect_ambiguous('provider_effect:crust','v1|signal_probe|'||attempt.id::text,
      'provider_call_ambiguous');
  else
    update app.sourcing_signal_probes set state='failed',error_code=error_value,
      completed_at=now_value,updated_at=now_value
    where attempt_id=attempt.id and state='calling';
    perform private.fail_provider_effect('provider_effect:crust','v1|signal_probe|'||attempt.id::text,error_value);
  end if;

  update app.sourcing_endpoint_call_gates set permit_id=null,attempt_id=null,work_id=null,generation=null,
    claim_token=null,acquired_at=null,expires_at=null,last_released_at=now_value,
    cooldown_until=case when retry_ms is null then cooldown_until
      else greatest(cooldown_until,now_value+retry_ms*interval '1 millisecond') end
  where endpoint='search' and attempt_id=attempt.id and permit_id=attempt.permit_id;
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
    'matchedCount',pg_catalog.cardinality(matched));
end
$function$;

comment on table app.sourcing_signal_probes is
  'Per Run generation, flag and ascending identity chunk: which accepted provider identities matched the open-to-work or recently-changed-jobs Search filter. Identities only; no profile content.';
comment on column app.sourcing_run_jobs.signal_probe_maximum_milli_credits is
  'Pinned total open-to-work and recently-changed-jobs probe reservation ceiling for this Run.';
comment on function private.register_sourcing_signal_probes(uuid,bigint,uuid) is
  'Worker-only: freezes ascending 100-identity chunks per flag from eligible, currently unsuppressed Crust Run results.';
comment on function private.admit_sourcing_signal_probe_call(uuid,bigint,uuid) is
  'Worker-only: expires stale probe calls as unknown, reserves 30 milli-credits per identity under the Run ceiling and commits calling on the shared search permit before HTTP.';
comment on function private.settle_sourcing_signal_probe_call(uuid,uuid,jsonb) is
  'Worker-only: settles one exact calling probe, keeping only matched identities that were requested, and releases the search permit.';

alter table app.sourcing_signal_probes enable row level security;
revoke all privileges on table app.sourcing_signal_probes
  from public,anon,authenticated,service_role,authenticator,supabase_auth_admin,provena_web,provena_worker,provena_backup;
grant select on table app.sourcing_signal_probes to provena_backup;
create policy sourcing_signal_probes_backup_select on app.sourcing_signal_probes
  as permissive for select to provena_backup using (true);

revoke all on function private.sourcing_signal_probe_ids_valid(bigint[],integer,integer),
  private.sourcing_signal_probe_person_id(jsonb),
  private.sourcing_signal_probe_counts(uuid,bigint),
  private.register_sourcing_signal_probes(uuid,bigint,uuid),
  private.release_sourcing_signal_probe_calling_attempt(app.sourcing_provider_attempts,timestamptz),
  private.admit_sourcing_signal_probe_call(uuid,bigint,uuid),
  private.settle_sourcing_signal_probe_call(uuid,uuid,jsonb)
  from public,anon,authenticated,provena_web,provena_worker;
grant execute on function private.register_sourcing_signal_probes(uuid,bigint,uuid),
  private.admit_sourcing_signal_probe_call(uuid,bigint,uuid),
  private.settle_sourcing_signal_probe_call(uuid,uuid,jsonb) to provena_worker;

reset role;
commit;
