begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- S3 (PRO-302): a company facts cache backing an `employer_definition`
-- checklist requirement ("worked at Ramp or other high-growth startups") and
-- the `employer_growth` preference. Two tiers: a cheap `/company/search` by-id
-- snapshot for every distinct employer a scan page observes, refreshed after
-- thirty days, and the expensive weekly `/company/enrich` headcount history,
-- fetched only for a company whose stint actually needs it to decide an
-- `employer_definition` requirement, capped per run and cached permanently
-- (history is a fact about the past; it never goes stale). This is a new,
-- smaller design, not the deleted A5 `app.employer_facts` cache
-- (20260911140000, dropped 20260917042941) -- it borrows that table's
-- `_bp` (basis point) and validity-check conventions but nothing else.
--
-- Every door here is worker-only, fenced by the calling
-- `execute-sourcing-scan-v1` job's exact claim token and a live lease,
-- mirroring `admit_sourcing_chat_lookup` (20260919130000). None of this
-- widens any web or worker grant beyond `provena_worker`.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 0. Critical fix: `evaluateSourcingChecklist` (@provena/application) now
--    always writes evidence v2 (adds `growthPctPerYear` / `growthMeasured` /
--    `definitionId`, S3), even for a spec with no `employer_definition`
--    requirement at all. Widen the S1 check before that ships, or every
--    existing checklist run (S1/S2, no S3 feature involved) would be
--    refused by this constraint.
-- ---------------------------------------------------------------------------

alter table app.candidate_evaluations
  drop constraint candidate_evaluations_kind_check;

alter table app.candidate_evaluations
  add constraint candidate_evaluations_kind_check check (
    (evaluation_kind = 'judgement' and ai_run_id is not null
      and score is not null and tier is not null
      and score between 0 and 100 and tier between 1 and 3
      and thresholds_version = 1 and pg_catalog.btrim(ranking_reason) <> ''
      and checklist_evidence_json is null)
    or (evaluation_kind = 'deterministic' and ai_run_id is null
      and score is not null and tier is not null
      and score between 0 and 100 and tier between 1 and 3
      and thresholds_version = 1 and ranking_reason = 'signal_criteria_only'
      and checklist_evidence_json is null)
    or (evaluation_kind = 'not_ranked' and ai_run_id is null
      and score is null and tier is null and thresholds_version = 1
      and ranking_reason = 'no_scorable_ranking_criteria'
      and checklist_evidence_json is null)
    or (evaluation_kind = 'checklist' and ai_run_id is null
      and tier in (1, 2) and (score is null or score between 0 and 100)
      and thresholds_version = 1
      and ranking_reason = case tier when 1 then 'checklist_match' else 'checklist_near_miss' end
      and checklist_evidence_json is not null
      and pg_catalog.jsonb_typeof(checklist_evidence_json) = 'object'
      and (checklist_evidence_json ->> 'schemaVersion')::int in (1, 2)
      and pg_catalog.octet_length(checklist_evidence_json::text) <= 16384)
  );

comment on column app.candidate_evaluations.checklist_evidence_json is
  'S1 (PRO-300) v1 / S3 (PRO-302) v2: closed-shape, data-only per-requirement evidence for a checklist evaluation (evaluation_kind = ''checklist'') -- null for every other kind. v2 adds growthPctPerYear/growthMeasured/definitionId; nothing writes v1 any more. Immutable, like every other evaluation column; a re-score is a new run/result, never an in-place edit.';

-- ---------------------------------------------------------------------------
-- 1. app.company_facts: the one row per provider company id.
-- ---------------------------------------------------------------------------

create table app.company_facts (
  provider_company_id bigint primary key,
  name text,
  year_founded integer,
  headcount_total bigint,
  headcount_growth_1m_bp integer,
  headcount_growth_3m_bp integer,
  headcount_growth_6m_bp integer,
  headcount_growth_12m_bp integer,
  total_investment_usd bigint,
  last_round_type text,
  last_fundraise_on date,
  ipo_on date,
  acquisition_status text,
  snapshot_observed_at timestamptz,
  snapshot_reserved_by_job_id uuid references app.job_runs (id) on delete set null,
  snapshot_reserved_until timestamptz,
  history_status text not null default 'none',
  history_observed_at timestamptz,
  history_from date,
  history_to date,
  history_requested_by_run_id uuid references app.sourcing_runs (id) on delete set null,
  history_reserved_by_job_id uuid references app.job_runs (id) on delete set null,
  history_reserved_until timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_facts_id_check check (
    provider_company_id between 1 and 9007199254740991
  ),
  constraint company_facts_history_status_check check (
    history_status in ('none', 'pending', 'complete', 'unavailable')
  ),
  constraint company_facts_values_check check ((
    (name is null or (pg_catalog.char_length(name) between 1 and 500
      and name = pg_catalog.btrim(name) and name !~ '[[:cntrl:]]'))
    and (year_founded is null or year_founded between 1600 and 2100)
    and (headcount_total is null or headcount_total between 0 and 9007199254740991)
    and (headcount_growth_1m_bp is null or headcount_growth_1m_bp between -1000000 and 10000000)
    and (headcount_growth_3m_bp is null or headcount_growth_3m_bp between -1000000 and 10000000)
    and (headcount_growth_6m_bp is null or headcount_growth_6m_bp between -1000000 and 10000000)
    and (headcount_growth_12m_bp is null or headcount_growth_12m_bp between -1000000 and 10000000)
    and (total_investment_usd is null or total_investment_usd between 0 and 9007199254740991)
    and (last_round_type is null or last_round_type ~ '^[a-z0-9][a-z0-9_]{0,79}$')
    and (acquisition_status is null or acquisition_status ~ '^[a-z0-9][a-z0-9_]{0,79}$')
  ) is true),
  constraint company_facts_history_dates_check check (
    history_from is null or history_to is null or history_from <= history_to
  ),
  constraint company_facts_snapshot_reservation_check check (
    (snapshot_reserved_by_job_id is null) = (snapshot_reserved_until is null)
  ),
  constraint company_facts_history_reservation_check check (
    (history_reserved_by_job_id is null) = (history_reserved_until is null)
  )
);

comment on table app.company_facts is
  'S3 (PRO-302). One row per Crustdata company id: a cheap snapshot (refreshed after 30 days) plus whether/when its weekly headcount history has been fetched. Worker-written only; the checklist evaluator and `employer_growth` signal read it through `private.load_company_facts`.';
comment on column app.company_facts.history_requested_by_run_id is
  'The first sourcing run that asked for this company''s history -- immutable once set, so a run''s 100-company history budget (`reserve_company_fact_fetches`) counts distinctly, and a later run reading already-cached history spends nothing.';

create index company_facts_snapshot_stale_idx
  on app.company_facts (snapshot_observed_at)
  where snapshot_observed_at is not null;
create index company_facts_history_requested_by_run_idx
  on app.company_facts (history_requested_by_run_id)
  where history_requested_by_run_id is not null;

-- ---------------------------------------------------------------------------
-- 2. app.company_headcount_history / app.company_funding_rounds: append-only.
-- ---------------------------------------------------------------------------

create table app.company_headcount_history (
  provider_company_id bigint not null references app.company_facts (provider_company_id) on delete restrict,
  observed_on date not null,
  headcount bigint not null check (headcount between 0 and 9007199254740991),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_headcount_history_pkey primary key (provider_company_id, observed_on)
);

comment on table app.company_headcount_history is
  'S3 (PRO-302). Weekly headcount observations from `/company/enrich`, append-only and permanent -- a past week''s headcount never changes. `growthWhileThere` (@provena/application) reads the points nearest a stint''s start and end.';

create table app.company_funding_rounds (
  provider_company_id bigint not null references app.company_facts (provider_company_id) on delete restrict,
  announced_on date not null,
  round_type text not null check (round_type ~ '^[a-z0-9][a-z0-9_]{0,79}$'),
  amount_usd bigint check (amount_usd is null or amount_usd between 0 and 9007199254740991),
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint company_funding_rounds_pkey primary key (provider_company_id, announced_on, round_type)
);

comment on table app.company_funding_rounds is
  'S3 (PRO-302). Dated funding rounds from `/company/enrich`, append-only and permanent. Not yet read by any checklist predicate; kept alongside the history it is fetched with rather than discarded.';

create function private.guard_company_facts_history_immutable()
returns trigger language plpgsql security definer set search_path = ''
as $function$
begin
  raise exception using errcode = '23514',
    message = 'Company headcount/funding history is append-only.';
end
$function$;

create trigger company_headcount_history_immutable
  before update or delete on app.company_headcount_history
  for each row execute function private.guard_company_facts_history_immutable();
create trigger company_funding_rounds_immutable
  before update or delete on app.company_funding_rounds
  for each row execute function private.guard_company_facts_history_immutable();

revoke all privileges on function private.guard_company_facts_history_immutable()
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- ---------------------------------------------------------------------------
-- 3. RLS + grants: worker-only, backup-readable, following the loop shape
--    `20260921010000_scoped_sending_adoption.sql` uses.
-- ---------------------------------------------------------------------------

do $tables$
declare table_name text;
begin
  foreach table_name in array array[
    'company_facts', 'company_headcount_history', 'company_funding_rounds'
  ] loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security', table_name
    );
    execute pg_catalog.format(
      'revoke all on app.%I from public, anon, authenticated, service_role, authenticator, supabase_auth_admin, provena_web, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on app.%I to provena_backup', table_name
    );
    execute pg_catalog.format(
      'create policy backup_select on app.%I for select to provena_backup using (true)',
      table_name
    );
  end loop;
end
$tables$;

-- The worker connects as `provena_worker`, whose own doors below are
-- `security definer`; the role itself gets no direct table grant, matching
-- every other worker-only table this migration's precedents use.
revoke all on app.company_facts, app.company_headcount_history, app.company_funding_rounds
from provena_worker;

-- ---------------------------------------------------------------------------
-- 4. Widen the shared Crust account-wide pacing gate for the two paid company
--    endpoints. Additive to the closed set `20260919130000` last widened.
-- ---------------------------------------------------------------------------

alter table app.crust_token_rate_gate
  drop constraint crust_token_rate_gate_last_admission_check,
  add constraint crust_token_rate_gate_last_admission_check check((
    (last_admission_id is null and last_endpoint is null and last_admitted_at is null) or
    (last_admission_id is not null
      and last_endpoint in ('discovery', 'search', 'profile', 'contact', 'identify', 'autocomplete', 'company_search', 'company_enrich')
      and last_admitted_at is not null)) is true);

create or replace function private.admit_crust_token_rate(
  p_admission_id uuid,p_endpoint text,p_token_limit_rpm numeric,p_consume boolean
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $function$
declare gate app.crust_token_rate_gate%rowtype; now_value timestamptz; spacing_ms bigint;
begin
  if p_admission_id is null or p_endpoint is null
    or p_endpoint not in ('discovery','search','profile','contact','identify','autocomplete','company_search','company_enrich')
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

comment on function private.admit_crust_token_rate(uuid,text,numeric,boolean) is
  'Account-wide Crust call pacing, shared by every Crust-calling worker slice: sourcing search/preview/find-companies, F8''s resolve tool, and S3''s company_search (30 rpm) / company_enrich (15 rpm) facts fetches. p_consume=false only locks and refreshes the row.';

-- ---------------------------------------------------------------------------
-- 5. Worker-only doors.
-- ---------------------------------------------------------------------------

-- Shared job-claim fence every door below opens with: the calling
-- `execute-sourcing-scan-v1` page step's own job, checked exactly like
-- `claim_sourcing_run_page` checks it before touching anything.
create function private.company_facts_claim_job(
  p_job_id uuid,
  p_claim_token uuid
)
returns app.job_runs
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare job_record app.job_runs%rowtype;
begin
  if p_job_id is null or p_claim_token is null then
    return null;
  end if;
  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-scan-v1'
  for share;
  if job_record.id is null
    or job_record.claim_token is distinct from p_claim_token
    or job_record.status <> 'processing'::app.work_status
    or job_record.lease_expires_at is null
    or job_record.lease_expires_at <= pg_catalog.transaction_timestamp()
  then
    return null;
  end if;
  return job_record;
end
$function$;

revoke all privileges on function private.company_facts_claim_job(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- Reservation lease: 180 seconds, matching `mark_sourcing_run_page_dispatched`'s
-- own worker-step lease horizon.
create function private.reserve_company_fact_fetches(
  p_job_id uuid,
  p_claim_token uuid,
  p_company_ids bigint[],
  p_kind text,
  p_run_id uuid
)
returns table (company_id bigint, outcome text)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  one_id bigint;
  existing app.company_facts%rowtype;
  reserved_count integer;
  history_budget_left integer;
begin
  if p_kind not in ('snapshot', 'history') or p_company_ids is null
    or pg_catalog.array_length(p_company_ids, 1) is null
    or pg_catalog.array_length(p_company_ids, 1) > 25
    or (p_kind = 'history' and p_run_id is null)
  then
    raise exception using errcode = '22023',
      message = 'Company facts reservation input is invalid.';
  end if;

  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    foreach one_id in array p_company_ids loop
      return query select one_id, 'pending_elsewhere'::text;
    end loop;
    return;
  end if;

  now_value := pg_catalog.transaction_timestamp();

  if p_kind = 'history' then
    select count(*) into reserved_count
    from app.company_facts
    where history_requested_by_run_id = p_run_id;
    history_budget_left := greatest(0, 100 - reserved_count);
  end if;

  foreach one_id in array p_company_ids loop
    insert into app.company_facts (provider_company_id)
    values (one_id)
    on conflict (provider_company_id) do nothing;

    select * into existing from app.company_facts
    where provider_company_id = one_id
    for update;

    if p_kind = 'snapshot' then
      if existing.snapshot_reserved_by_job_id is not null
        and existing.snapshot_reserved_by_job_id <> job_record.id
        and existing.snapshot_reserved_until > now_value
      then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.snapshot_observed_at is not null
        and existing.snapshot_observed_at > now_value - interval '30 days'
      then
        return query select one_id, 'fresh'::text;
        continue;
      end if;
      update app.company_facts
      set snapshot_reserved_by_job_id = job_record.id,
        snapshot_reserved_until = now_value + interval '180 seconds',
        updated_at = now_value
      where provider_company_id = one_id;
      return query select one_id, 'reserve'::text;
    else
      if existing.history_status = 'complete' then
        return query select one_id, 'fresh'::text;
        continue;
      end if;
      if existing.history_reserved_by_job_id is not null
        and existing.history_reserved_by_job_id <> job_record.id
        and existing.history_reserved_until > now_value
      then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.history_requested_by_run_id is null and history_budget_left <= 0 then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      if existing.history_requested_by_run_id is null then
        history_budget_left := history_budget_left - 1;
      end if;
      update app.company_facts
      set history_status = 'pending',
        history_reserved_by_job_id = job_record.id,
        history_reserved_until = now_value + interval '180 seconds',
        history_requested_by_run_id = coalesce(history_requested_by_run_id, p_run_id),
        updated_at = now_value
      where provider_company_id = one_id;
      return query select one_id, 'reserve'::text;
    end if;
  end loop;
end
$function$;

comment on function private.reserve_company_fact_fetches(uuid, uuid, bigint[], text, uuid) is
  'S3 (PRO-302). Reserve up to 25 companies for a snapshot or history fetch under the calling scan page''s own job lease. Snapshot reserves when never fetched or older than 30 days; history reserves only while `none`/expired-reservation and the run''s 100-company history budget (counted by `history_requested_by_run_id`) is not spent. A replay under the same still-live job/claim answers the same set (the reservation is idempotent on this job).';

create function private.record_company_fact_snapshots(
  p_job_id uuid,
  p_claim_token uuid,
  p_snapshots jsonb
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  row_value jsonb;
  written_count integer := 0;
begin
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null or p_snapshots is null
    or pg_catalog.jsonb_typeof(p_snapshots) <> 'array'
  then
    return 0;
  end if;
  now_value := pg_catalog.transaction_timestamp();

  for row_value in select * from pg_catalog.jsonb_array_elements(p_snapshots) loop
    insert into app.company_facts (
      provider_company_id, name, year_founded, headcount_total,
      headcount_growth_1m_bp, headcount_growth_3m_bp,
      headcount_growth_6m_bp, headcount_growth_12m_bp,
      total_investment_usd, last_round_type, last_fundraise_on,
      ipo_on, acquisition_status, snapshot_observed_at,
      snapshot_reserved_by_job_id, snapshot_reserved_until, updated_at
    )
    values (
      (row_value ->> 'providerCompanyId')::bigint,
      row_value ->> 'name',
      (row_value ->> 'yearFounded')::integer,
      (row_value ->> 'headcountTotal')::bigint,
      (row_value ->> 'headcountGrowth1mBp')::integer,
      (row_value ->> 'headcountGrowth3mBp')::integer,
      (row_value ->> 'headcountGrowth6mBp')::integer,
      (row_value ->> 'headcountGrowth12mBp')::integer,
      (row_value ->> 'totalInvestmentUsd')::bigint,
      row_value ->> 'lastRoundType',
      (row_value ->> 'lastFundraiseOn')::date,
      (row_value ->> 'ipoOn')::date,
      row_value ->> 'acquisitionStatus',
      now_value, null, null, now_value
    )
    on conflict (provider_company_id) do update set
      name = excluded.name,
      year_founded = excluded.year_founded,
      headcount_total = excluded.headcount_total,
      headcount_growth_1m_bp = excluded.headcount_growth_1m_bp,
      headcount_growth_3m_bp = excluded.headcount_growth_3m_bp,
      headcount_growth_6m_bp = excluded.headcount_growth_6m_bp,
      headcount_growth_12m_bp = excluded.headcount_growth_12m_bp,
      total_investment_usd = excluded.total_investment_usd,
      last_round_type = excluded.last_round_type,
      last_fundraise_on = excluded.last_fundraise_on,
      ipo_on = excluded.ipo_on,
      acquisition_status = excluded.acquisition_status,
      snapshot_observed_at = excluded.snapshot_observed_at,
      snapshot_reserved_by_job_id = null,
      snapshot_reserved_until = null,
      updated_at = excluded.updated_at
    where app.company_facts.provider_company_id = excluded.provider_company_id;
    written_count := written_count + 1;
  end loop;

  return written_count;
end
$function$;

comment on function private.record_company_fact_snapshots(uuid, uuid, jsonb) is
  'S3 (PRO-302). Upserts a batch of `/company/search` by-id snapshot results, clearing the snapshot reservation. `growth*Bp` fields are basis points (percent * 100), matching the deleted A5 `employer_facts` cache''s own convention.';

create function private.record_company_history(
  p_job_id uuid,
  p_claim_token uuid,
  p_company_id bigint,
  p_points jsonb,
  p_rounds jsonb,
  p_status text
)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  point_value jsonb;
  round_value jsonb;
  min_observed date;
  max_observed date;
begin
  if p_status not in ('complete', 'unavailable') or p_company_id is null then
    raise exception using errcode = '22023',
      message = 'Company history record input is invalid.';
  end if;
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return 'stale';
  end if;
  now_value := pg_catalog.transaction_timestamp();

  if p_status = 'complete' then
    for point_value in select * from pg_catalog.jsonb_array_elements(coalesce(p_points, '[]'::jsonb)) loop
      insert into app.company_headcount_history (provider_company_id, observed_on, headcount)
      values (
        p_company_id,
        (point_value ->> 'observedOn')::date,
        (point_value ->> 'headcount')::bigint
      )
      on conflict (provider_company_id, observed_on) do nothing;
    end loop;
    for round_value in select * from pg_catalog.jsonb_array_elements(coalesce(p_rounds, '[]'::jsonb)) loop
      insert into app.company_funding_rounds (provider_company_id, announced_on, round_type, amount_usd)
      values (
        p_company_id,
        (round_value ->> 'announcedOn')::date,
        round_value ->> 'roundType',
        (round_value ->> 'amountUsd')::bigint
      )
      on conflict (provider_company_id, announced_on, round_type) do nothing;
    end loop;

    select min(observed_on), max(observed_on) into min_observed, max_observed
    from app.company_headcount_history
    where provider_company_id = p_company_id;

    update app.company_facts
    set history_status = 'complete',
      history_observed_at = now_value,
      history_from = min_observed,
      history_to = max_observed,
      history_reserved_by_job_id = null,
      history_reserved_until = null,
      updated_at = now_value
    where provider_company_id = p_company_id;
  else
    update app.company_facts
    set history_status = 'unavailable',
      history_observed_at = now_value,
      history_reserved_by_job_id = null,
      history_reserved_until = null,
      updated_at = now_value
    where provider_company_id = p_company_id;
  end if;

  return 'recorded';
end
$function$;

comment on function private.record_company_history(uuid, uuid, bigint, jsonb, jsonb, text) is
  'S3 (PRO-302). Insert-ignore weekly headcount points and funding rounds on their unique keys (append-only), and settle the company''s `history_status`. `unavailable` (a provider refusal or an empty response) still clears the reservation without writing rows.';

create function private.load_company_facts(
  p_company_ids bigint[]
)
returns table (
  provider_company_id bigint,
  name text,
  year_founded integer,
  acquisition_status text,
  ipo_on date,
  total_investment_usd bigint,
  headcount_growth_12m_bp integer,
  snapshot_observed_at timestamptz,
  history_status text,
  history_points jsonb
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    f.provider_company_id,
    f.name,
    f.year_founded,
    f.acquisition_status,
    f.ipo_on,
    f.total_investment_usd,
    f.headcount_growth_12m_bp,
    f.snapshot_observed_at,
    f.history_status,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object('observedOn', h.observed_on, 'headcount', h.headcount)
        order by h.observed_on
      )
      from app.company_headcount_history h
      where h.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as history_points
  from app.company_facts f
  where f.provider_company_id = any (p_company_ids)
$function$;

comment on function private.load_company_facts(bigint[]) is
  'S3 (PRO-302). Cache-only read: never fetches, so a re-score after a definition edit (S5, PRO-303) spends no Crustdata credits. Also what the checklist evaluator and `employer_growth` signal read for an already-scanned run.';

create function private.admit_company_fact_fetch(
  p_job_id uuid,
  p_claim_token uuid,
  p_endpoint text
)
returns table (outcome text, next_eligible_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  admission jsonb;
  rpm numeric;
begin
  if p_endpoint not in ('company_search', 'company_enrich') then
    raise exception using errcode = '22023',
      message = 'Company facts admission endpoint is invalid.';
  end if;
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return query select 'stale'::text, null::timestamptz;
    return;
  end if;

  rpm := case p_endpoint when 'company_search' then 30 else 15 end;
  admission := private.admit_crust_token_rate(
    pg_catalog.gen_random_uuid(), p_endpoint, rpm, true
  );

  return query select
    admission ->> 'outcome',
    case when admission ->> 'nextEligibleAt' is not null
      then (admission ->> 'nextEligibleAt')::timestamptz
      else null end;
end
$function$;

comment on function private.admit_company_fact_fetch(uuid, uuid, text) is
  'S3 (PRO-302). Thin fence in front of the shared account-wide `admit_crust_token_rate` gate: `company_search` at 30 rpm, `company_enrich` at 15 rpm. Reports the local gate''s own admitted/waiting outcome only -- provider-reported credit exhaustion or entitlement refusal is a fact about the dispatched HTTP call itself, observed and handled by the calling worker composition (`apps/workflows`), not by this door.';

revoke all privileges on function
  private.reserve_company_fact_fetches(uuid, uuid, bigint[], text, uuid),
  private.record_company_fact_snapshots(uuid, uuid, jsonb),
  private.record_company_history(uuid, uuid, bigint, jsonb, jsonb, text),
  private.load_company_facts(bigint[]),
  private.admit_company_fact_fetch(uuid, uuid, text)
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.reserve_company_fact_fetches(uuid, uuid, bigint[], text, uuid),
  private.record_company_fact_snapshots(uuid, uuid, jsonb),
  private.record_company_history(uuid, uuid, bigint, jsonb, jsonb, text),
  private.load_company_facts(bigint[]),
  private.admit_company_fact_fetch(uuid, uuid, text)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 6. S2 credit accounting: a company-credits column beside the existing
--    people-credits one, and a narrow standalone recording door rather than
--    widening `settle_sourcing_run_page` (S2, 20260926120000) itself -- that
--    function's own claim/dispatch/settle contract is unchanged here, so this
--    migration cannot regress it. `execute-sourcing-scan-v1` (apps/workflows)
--    calls this once per page, after `ensureCompanyFacts` and before the
--    existing settle door.
-- ---------------------------------------------------------------------------

alter table app.sourcing_run_pages
  add column company_credits_used_milli bigint not null default 0
    check (company_credits_used_milli >= 0);
alter table app.sourcing_runs
  add column company_credits_used_milli bigint not null default 0
    check (company_credits_used_milli >= 0);

create function private.record_company_credits_used(
  p_job_id uuid,
  p_claim_token uuid,
  p_page_id uuid,
  p_company_credits_used_milli bigint
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
begin
  if p_page_id is null or p_company_credits_used_milli is null
    or p_company_credits_used_milli < 0
  then
    return false;
  end if;
  job_record := private.company_facts_claim_job(p_job_id, p_claim_token);
  if job_record.id is null then
    return false;
  end if;
  select * into run_record from app.sourcing_runs
  where job_run_id = job_record.id
  for update;
  if run_record.id is null then
    return false;
  end if;
  select * into page_record from app.sourcing_run_pages
  where id = p_page_id and sourcing_run_id = run_record.id
  for update;
  if page_record.id is null then
    return false;
  end if;
  update app.sourcing_run_pages
  set company_credits_used_milli = company_credits_used_milli + p_company_credits_used_milli
  where id = p_page_id;
  update app.sourcing_runs
  set company_credits_used_milli = company_credits_used_milli + p_company_credits_used_milli
  where id = run_record.id;
  return true;
end
$function$;

comment on function private.record_company_credits_used(uuid, uuid, uuid, bigint) is
  'S3 (PRO-302). Adds this page''s company-facts credit spend to both the page and run totals, fenced by the calling scan page step''s own job claim. Separate from `settle_sourcing_run_page` (S2) so that function''s own contract is untouched.';

revoke all privileges on function private.record_company_credits_used(uuid, uuid, uuid, bigint)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_backup;
grant execute on function private.record_company_credits_used(uuid, uuid, uuid, bigint)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 7. Backfill/mirror bookkeeping: schema revision.
-- ---------------------------------------------------------------------------

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20260927120000', '20260927120000', null);

reset search_path;
reset role;
commit;
