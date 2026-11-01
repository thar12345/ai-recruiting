begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- The profile judge reads evidence about a person instead of titles alone.
--
-- 1. A company's description is cached with its other facts, so the judge can
--    read what a person's current employer does. Exa returns it with the
--    company entity at no extra charge. A snapshot cached before this
--    revision has none and reads as "no description": the column is nullable
--    and nothing backfills it. `description_observed_at` records when a
--    description lookup last answered for the company, a no-match answer
--    included, so a company with no description is looked up again once it is
--    older than the thirty-day window and not before, and the reservation door
--    takes a `description` kind that is fresh by that column alone.
-- 2. A person whose judged requirements could not be decided is ranked among
--    the near misses behind those with fewer of them open. The judge's band
--    already keeps such a person visible; this orders them.
-- 3. The saved profile that grounds a submission note drops `profileText`,
--    the scrubbed About and Experience text a v5 snapshot may carry for the
--    judge alone. A snapshot without it yields byte-identical text, so a
--    context already pinned by checksum still verifies.
--
-- Purely additive for a deployed build: the read door gains a trailing column
-- its callers name around, the snapshot door keeps its signature and accepts a
-- key an older caller never sends, and the ranking keeps its signature. A
-- worker that reads `description` needs this revision, so only the worker
-- minimum moves.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 1. app.company_facts.description
-- ---------------------------------------------------------------------------

alter table app.company_facts
  add column description text,
  add column description_observed_at timestamptz,
  add constraint company_facts_description_check check (
    description is null
    or (pg_catalog.length(description) between 1 and 1000
      and description = pg_catalog.btrim(description)
      and description !~ '[[:cntrl:]]')
  );

comment on column app.company_facts.description is
  'What the company says it does, bounded to 1,000 characters with no control characters. Exa only. Null for a Crust company, for a lookup that found nothing, and for a snapshot cached before this column existed: null reads as no description, never as none exists.';

comment on column app.company_facts.description_observed_at is
  'When a description lookup last answered for this company, an Exa lookup that found no entity included. Null for a company never looked up for a description, which is what a snapshot cached before this column existed reads as. The description pass looks the company up again only when this is null or older than thirty days.';

drop function private.load_company_facts(text, text[]);

create function private.load_company_facts(
  p_provider text,
  p_company_ids text[]
)
returns table(
  provider_company_id text,
  name text,
  year_founded integer,
  acquisition_status text,
  ipo_on date,
  total_investment_usd bigint,
  headcount_growth_12m_bp integer,
  snapshot_observed_at timestamptz,
  history_status text,
  history_points jsonb,
  headcount_total bigint,
  last_round_type text,
  last_fundraise_on date,
  funding_rounds jsonb,
  description text,
  description_observed_at timestamptz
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
      where h.provider = f.provider
        and h.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as history_points,
    f.headcount_total,
    f.last_round_type,
    f.last_fundraise_on,
    coalesce(
      (select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'announcedOn', r.announced_on,
          'roundType', r.round_type,
          'amountUsd', r.amount_usd
        )
        order by r.announced_on, r.round_type
      )
      from app.company_funding_rounds r
      where r.provider = f.provider
        and r.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as funding_rounds,
    f.description,
    f.description_observed_at
  from app.company_facts f
  where f.provider = p_provider
    and f.provider_company_id = any (p_company_ids)
$function$;

comment on function private.load_company_facts(text, text[]) is
  'The stored facts of the named provider''s companies, keyed by the provider''s text company id, with the cached description (null when none was stored) and when a description lookup last answered.';

revoke all privileges on function private.load_company_facts(text, text[])
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_company_facts(text, text[])
to provena_worker;

create or replace function private.record_company_fact_snapshots(
  p_job_id uuid,
  p_claim_token uuid,
  p_snapshots jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  row_value jsonb;
  description_value text;
  provider_value text;
  existing_observed_at timestamptz;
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
    -- Bounded here as well as by the caller (control characters and whitespace
    -- runs become one space, then 1,000 characters), so a description the
    -- column's check would refuse is stored shortened or not at all instead of
    -- failing the whole page's snapshots.
    description_value := nullif(pg_catalog.btrim(pg_catalog.left(
      pg_catalog.regexp_replace(
        coalesce(row_value ->> 'description', ''), '[[:space:][:cntrl:]]+', ' ', 'g'),
      1000)), '');

    provider_value := coalesce(row_value ->> 'provider', 'crust');

    -- A lookup that found no entity, for a company whose facts are fresh,
    -- answers the description question and nothing else: it must not blank
    -- facts a code rule is reading. A company with no fresh snapshot is
    -- written whole, so the miss is cached as it always was.
    if provider_value = 'exa'
      and coalesce((row_value ->> 'matched')::boolean, true) is false
    then
      select facts.snapshot_observed_at into existing_observed_at
      from app.company_facts as facts
      where facts.provider = provider_value
        and facts.provider_company_id = row_value ->> 'providerCompanyId';
      if existing_observed_at is not null
        and existing_observed_at > now_value - interval '30 days'
      then
        update app.company_facts as facts
        set description_observed_at = now_value,
          snapshot_reserved_by_job_id = null,
          snapshot_reserved_until = null,
          updated_at = now_value
        where facts.provider = provider_value
          and facts.provider_company_id = row_value ->> 'providerCompanyId';
        written_count := written_count + 1;
        continue;
      end if;
    end if;

    insert into app.company_facts (
      provider, provider_company_id, name, logo_url, year_founded,
      headcount_total, headcount_growth_1m_bp, headcount_growth_3m_bp,
      headcount_growth_6m_bp, headcount_growth_12m_bp,
      total_investment_usd, last_round_type, last_fundraise_on,
      ipo_on, acquisition_status, description, description_observed_at,
      snapshot_observed_at,
      snapshot_reserved_by_job_id, snapshot_reserved_until, updated_at
    )
    values (
      provider_value,
      row_value ->> 'providerCompanyId',
      row_value ->> 'name', row_value ->> 'logoUrl',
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
      description_value,
      case when provider_value = 'exa' then now_value end,
      now_value, null, null, now_value
    )
    on conflict (provider, provider_company_id) do update set
      name = excluded.name, logo_url = excluded.logo_url,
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
      description = excluded.description,
      description_observed_at = excluded.description_observed_at,
      snapshot_observed_at = excluded.snapshot_observed_at,
      snapshot_reserved_by_job_id = null,
      snapshot_reserved_until = null,
      updated_at = excluded.updated_at
    where app.company_facts.provider = excluded.provider
      and app.company_facts.provider_company_id = excluded.provider_company_id;
    written_count := written_count + 1;
  end loop;

  return written_count;
end
$function$;

-- The reservation door takes a third kind, `description`, beside `snapshot` and
-- `history`. It reserves and answers fresh exactly as a snapshot does, except
-- that its freshness is `description_observed_at`.
create or replace function private.reserve_company_fact_fetches(
  p_job_id uuid,
  p_claim_token uuid,
  p_provider text,
  p_company_ids text[],
  p_kind text,
  p_run_id uuid
)
returns table(company_id text, outcome text)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  now_value timestamptz;
  one_id text;
  existing app.company_facts%rowtype;
  reserved_count integer;
  history_budget_left integer;
begin
  if p_provider not in ('crust', 'exa')
    or p_kind not in ('snapshot', 'history', 'description') or p_company_ids is null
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
    where company_facts.provider = p_provider
      and history_requested_by_run_id = p_run_id;
    history_budget_left := greatest(0, 100 - reserved_count);
  end if;

  foreach one_id in array p_company_ids loop
    insert into app.company_facts (provider, provider_company_id)
    values (p_provider, one_id)
    on conflict (provider, provider_company_id) do nothing;

    select * into existing from app.company_facts
    where company_facts.provider = p_provider
      and provider_company_id = one_id
    for update;

    if p_kind in ('snapshot', 'description') then
      if existing.snapshot_reserved_by_job_id is not null
        and existing.snapshot_reserved_by_job_id <> job_record.id
        and existing.snapshot_reserved_until > now_value
      then
        return query select one_id, 'pending_elsewhere'::text;
        continue;
      end if;
      -- A snapshot is fresh by its own date; a description is fresh by the
      -- date a description lookup last answered, so a company cached before
      -- descriptions existed is looked up once and then left alone.
      if (p_kind = 'snapshot'
          and existing.snapshot_observed_at is not null
          and existing.snapshot_observed_at > now_value - interval '30 days')
        or (p_kind = 'description'
          and existing.description_observed_at is not null
          and existing.description_observed_at > now_value - interval '30 days')
      then
        return query select one_id, 'fresh'::text;
        continue;
      end if;
      update app.company_facts
      set snapshot_reserved_by_job_id = job_record.id,
        snapshot_reserved_until = now_value + interval '180 seconds',
        updated_at = now_value
      where company_facts.provider = p_provider
        and provider_company_id = one_id;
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
      where company_facts.provider = p_provider
        and provider_company_id = one_id;
      return query select one_id, 'reserve'::text;
    end if;
  end loop;
end
$function$;

comment on function private.reserve_company_fact_fetches(uuid, uuid, text, text[], text, uuid) is
  'Reserves snapshot, history or description fetches for the named provider''s companies, fenced by the calling job''s claim. A description is fresh for thirty days from the last description lookup, whatever the snapshot''s own date.';

-- ---------------------------------------------------------------------------
-- 2. Near misses: fewer unconfirmed requirements first.
--    The same re-rank as before, with one key added between the band and the
--    score: among near misses, the number of requirements whose status is
--    unverified, ascending. A judged requirement the profile could not decide
--    is stored with that status, so a person with one open requirement ranks
--    ahead of one with three, and a person who fell short on a decided
--    requirement ranks ahead of both. Every other row orders as it did.
-- ---------------------------------------------------------------------------

create or replace function private.rank_checklist_run_results(p_run_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $function$
begin
  update app.sourcing_run_results as result_row
  set match_rank = match_rank + 1000000
  where result_row.sourcing_run_id = p_run_id
    and result_row.match_rank is not null;

  with ordered as (
    select result_row.id,
      pg_catalog.row_number() over (
        order by
          case result_row.band when 'match' then 1 when 'near_miss' then 2 else 3 end,
          case
            when result_row.band = 'near_miss'
              and pg_catalog.jsonb_typeof(
                evaluation_row.checklist_evidence_json -> 'requirements') = 'array'
            then (
              select pg_catalog.count(*)::integer
              from pg_catalog.jsonb_array_elements(
                evaluation_row.checklist_evidence_json -> 'requirements'
              ) as requirement(value)
              where requirement.value ->> 'status' = 'unverified'
            )
            else 0
          end asc,
          case
            when result_row.band = 'near_miss'
              and evaluation_row.checklist_evidence_json is not null
            then pg_catalog.round(
              (result_row.match_score * coalesce(
                (evaluation_row.checklist_evidence_json ->> 'closeness')::numeric, 1
              ))::numeric, 4
            )
            else result_row.match_score
          end desc nulls last,
          result_row.provider_rank asc
      ) as new_rank
    from app.sourcing_run_results as result_row
    left join app.candidate_evaluations as evaluation_row
      on evaluation_row.sourcing_run_result_id = result_row.id
    where result_row.sourcing_run_id = p_run_id
      and result_row.eligibility <> 'filtered'
  )
  update app.sourcing_run_results as result_row
  set match_rank = ordered.new_rank
  from ordered
  where ordered.id = result_row.id;
end
$function$;

comment on function private.rank_checklist_run_results(uuid) is
  'The band-aware re-rank over a checklist run''s every non-filtered row, run once judging resolves every awaiting row. Match first, then near misses ordered by how few requirements are unverified, then by score times closeness, then by provider rank.';

-- ---------------------------------------------------------------------------
-- 3. The saved profile that grounds a submission note.
-- ---------------------------------------------------------------------------

create or replace function private.triage_submission_profile_text(p_snapshot_id uuid)
returns text language sql stable security definer set search_path = ''
as $function$
  select pg_catalog.jsonb_build_object(
    'fullName', snapshot.full_name,
    'headline', snapshot.current_headline,
    'currentTitle', snapshot.current_title,
    'currentCompanyName', snapshot.current_company_name,
    'savedProfile', snapshot.profile_json - 'profileText')::text
  from app.person_profile_snapshots as snapshot
  where snapshot.id = p_snapshot_id
$function$;

comment on function private.triage_submission_profile_text(uuid) is
  'Complete saved profile context for submission notes, without the judge-only profileText a v5 snapshot may carry; legacy pinned projections are unchanged.';

do $check$
begin
  if not exists (
    select 1 from pg_catalog.pg_attribute attribute
    where attribute.attrelid = 'app.company_facts'::pg_catalog.regclass
      and attribute.attname = 'description' and not attribute.attisdropped
  ) then
    raise exception 'app.company_facts.description is required';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.record_company_fact_snapshots(uuid,uuid,jsonb)'::pg_catalog.regprocedure
  ) not like '%description_value%' then
    raise exception 'record_company_fact_snapshots does not store the description';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.reserve_company_fact_fetches(uuid,uuid,text,text[],text,uuid)'::pg_catalog.regprocedure
  ) not like '%description_observed_at%' then
    raise exception 'reserve_company_fact_fetches does not reserve description fetches';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.triage_submission_profile_text(uuid)'::pg_catalog.regprocedure
  ) not like '%- ''profileText''%' then
    raise exception 'triage_submission_profile_text does not drop profileText';
  end if;
  if pg_catalog.pg_get_functiondef(
    'private.rank_checklist_run_results(uuid)'::pg_catalog.regprocedure
  ) not like '%''unverified''%' then
    raise exception 'rank_checklist_run_results does not order by unconfirmed requirements';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261101021039', '20261031000300', null);

reset search_path;
reset role;
commit;
