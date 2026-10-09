begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-311 (T4): company stage and size in the company-facts read.
--
-- `app.company_facts` already stores `name`, `headcount_total`,
-- `last_round_type` and `last_fundraise_on`, and `record_company_fact_snapshots`
-- already reads all four JSON keys; the snapshot adapter simply never sent
-- them. `app.company_funding_rounds` already holds the dated rounds the
-- history fetch writes. Nothing reads either until the checklist evaluator's
-- stage and size checks, so `private.load_company_facts` now returns the
-- snapshot's headcount, last round type and date, and the company's dated
-- funding rounds. No table, column, constraint, policy or write door changes.
--
-- A `CREATE OR REPLACE` cannot widen a RETURNS TABLE shape, so the function
-- is dropped and recreated (S5a and S7's precedent). The first ten columns
-- keep their names, types and order; the four new ones are appended, so an
-- older worker's ten-column select still resolves.
-- ---------------------------------------------------------------------------

drop function private.load_company_facts(bigint[]);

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
  history_points jsonb,
  headcount_total bigint,
  last_round_type text,
  last_fundraise_on date,
  funding_rounds jsonb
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
      where r.provider_company_id = f.provider_company_id),
      '[]'::jsonb
    ) as funding_rounds
  from app.company_facts f
  where f.provider_company_id = any (p_company_ids)
$function$;

comment on function private.load_company_facts(bigint[]) is
  'S3 (PRO-302). Cache-only read: never fetches, so a re-score after a definition edit (S5, PRO-303) spends no Crustdata credits. Also what the checklist evaluator and `employer_growth` signal read for an already-scanned run. PRO-311 (T4): also returns the snapshot''s headcount_total, last_round_type and last_fundraise_on and the company''s dated funding_rounds (ascending), which the stage and size checks read.';

comment on table app.company_funding_rounds is
  'S3 (PRO-302). Dated funding rounds from `/company/enrich`, append-only and permanent. PRO-311 (T4): read by the checklist evaluator''s funding-stage check through `private.load_company_facts`, together with the snapshot''s own dated last round.';

revoke all privileges on function
  private.load_company_facts(bigint[])
from
  public, anon, authenticated, service_role, authenticator,
  supabase_auth_admin, provena_web, provena_worker, provena_backup;

grant execute on function
  private.load_company_facts(bigint[])
to provena_worker;

-- ---------------------------------------------------------------------------
-- Snapshots cached before this revision carry no name, headcount or last
-- round, yet stay "fresh" for thirty days, so a stage or size requirement over
-- them would read "not known" for up to a month and could pull a two-credit
-- history plan for a stint a 0.03-credit snapshot decides. Backdating
-- `snapshot_observed_at` past the freshness window makes the next scan or
-- estimate that needs the company re-fetch it. This deliberately changes an
-- observation time; the stored values stay readable until then. A rescore
-- never fetches, so it reads the old values until a scan refreshes them.
-- ---------------------------------------------------------------------------

update app.company_facts
set snapshot_observed_at = least(
      snapshot_observed_at,
      pg_catalog.transaction_timestamp() - interval '31 days'
    ),
    updated_at = pg_catalog.transaction_timestamp()
where snapshot_observed_at is not null
  and name is null
  and headcount_total is null
  and last_round_type is null
  and last_fundraise_on is null;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261004000000', '20261004000000', null);

reset search_path;
reset role;

commit;
