-- PRO-311 (T4): `private.load_company_facts` returns the snapshot's headcount,
-- last round type and date and the company's dated funding rounds, so the
-- checklist evaluator can read a company's stage and size while a person
-- worked there. Proves the revision row, the widened return shape (the first
-- ten columns unchanged), grants, ordering and empty-array behaviour, an older
-- worker's ten-column select, the table comment, the one-off ageing of
-- snapshots cached without these fields, and that the existing write doors
-- store what the read now returns.
begin;

select plan(20);

select ok(
  exists (
    select 1
    from app.schema_revisions as revision
    where revision.revision = '20261004000000'
      and revision.minimum_runtime_revision = '20261004000000'
      and revision.release_sha is null
  ),
  'the company facts stage and size revision raises the runtime floor to itself'
);

select is(
  pg_catalog.pg_get_function_result('private.load_company_facts(bigint[])'::regprocedure),
  'TABLE(provider_company_id bigint, name text, year_founded integer, acquisition_status text, ipo_on date, total_investment_usd bigint, headcount_growth_12m_bp integer, snapshot_observed_at timestamp with time zone, history_status text, history_points jsonb, headcount_total bigint, last_round_type text, last_fundraise_on date, funding_rounds jsonb)',
  'load_company_facts keeps its ten columns in order and appends the four new ones'
);

select ok(
  pg_catalog.has_function_privilege(
    'provena_worker', 'private.load_company_facts(bigint[])', 'execute'
  ),
  'provena_worker may execute load_company_facts'
);

select ok(
  not pg_catalog.has_function_privilege(
    'provena_web', 'private.load_company_facts(bigint[])', 'execute'
  )
  and not pg_catalog.has_function_privilege(
    'provena_backup', 'private.load_company_facts(bigint[])', 'execute'
  )
  and not pg_catalog.has_function_privilege(
    'anon', 'private.load_company_facts(bigint[])', 'execute'
  )
  and not pg_catalog.has_function_privilege(
    'authenticated', 'private.load_company_facts(bigint[])', 'execute'
  ),
  'no web, backup, anon or authenticated role may execute load_company_facts'
);

-- ---------------------------------------------------------------------------
-- Seed: one company with a snapshot, two out-of-order rounds and a history
-- point; one with a snapshot only; one with no stage or size fields at all.
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.company_facts (
  provider_company_id, name, year_founded, headcount_total, last_round_type,
  last_fundraise_on, snapshot_observed_at, history_status
) values
  ('181001', 'Synthetic Stage Co', 2019, 180, 'series_c', '2024-06-01',
   pg_catalog.transaction_timestamp(), 'complete'),
  ('181002', 'Synthetic Snapshot Co', 2020, 40, 'seed', '2022-03-15',
   pg_catalog.transaction_timestamp(), 'none'),
  ('181003', null, null, null, null, null,
   pg_catalog.transaction_timestamp(), 'none');

insert into app.company_funding_rounds (
  provider_company_id, announced_on, round_type, amount_usd
) values
  ('181001', '2023-02-15', 'series_c', 40000000),
  ('181001', '2021-05-15', 'series_b', null),
  ('181001', '2021-05-15', 'series_a', 8000000);

insert into app.company_headcount_history (
  provider_company_id, observed_on, headcount
) values ('181001', '2023-02-13', 120);

reset role;

grant provena_worker to postgres with inherit false, set true;
set local role provena_worker;
select pg_catalog.jsonb_object_agg(
  loaded.provider_company_id::text, pg_catalog.to_jsonb(loaded)
) as loaded
from private.load_company_facts(array[181001, 181002, 181003, 181999]::bigint[]) as loaded
\gset
select pg_catalog.count(*) as old_shape_count
from (
  select
    provider_company_id, name, year_founded, acquisition_status, ipo_on,
    total_investment_usd, headcount_growth_12m_bp, snapshot_observed_at,
    history_status, history_points
  from private.load_company_facts(array[181001, 181002]::bigint[])
) as old_shape
\gset
reset role;

select is(
  (:'loaded'::jsonb -> '181001' ->> 'headcount_total')::bigint,
  180::bigint,
  'the snapshot headcount is returned'
);

select is(
  (:'loaded'::jsonb -> '181001' ->> 'last_round_type'),
  'series_c',
  'the snapshot last round type is returned'
);

select is(
  (:'loaded'::jsonb -> '181001' ->> 'last_fundraise_on')::date,
  '2024-06-01'::date,
  'the snapshot last round date is returned'
);

select is(
  (:'loaded'::jsonb -> '181001' -> 'funding_rounds'),
  '[
    {"announcedOn": "2021-05-15", "roundType": "series_a", "amountUsd": 8000000},
    {"announcedOn": "2021-05-15", "roundType": "series_b", "amountUsd": null},
    {"announcedOn": "2023-02-15", "roundType": "series_c", "amountUsd": 40000000}
  ]'::jsonb,
  'funding rounds are ordered by announced date then round type, keeping a null amount'
);

select is(
  (:'loaded'::jsonb -> '181001' -> 'history_points'),
  '[{"observedOn": "2023-02-13", "headcount": 120}]'::jsonb,
  'the headcount history is unchanged'
);

select is(
  (:'loaded'::jsonb -> '181002' -> 'funding_rounds'),
  '[]'::jsonb,
  'a company with no cached rounds returns an empty array'
);

select is(
  (:'loaded'::jsonb -> '181002' -> 'history_points'),
  '[]'::jsonb,
  'a company with no cached history still returns an empty array'
);

select ok(
  (:'loaded'::jsonb -> '181003' ->> 'headcount_total') is null
  and (:'loaded'::jsonb -> '181003' ->> 'last_round_type') is null
  and (:'loaded'::jsonb -> '181003' ->> 'last_fundraise_on') is null,
  'a snapshot without stage or size fields returns them as null'
);

select ok(
  not (:'loaded'::jsonb) ? '181999',
  'an id with no row returns no row'
);

select is(
  :'old_shape_count'::bigint,
  2::bigint,
  'selecting only the original ten column names still works for an older worker'
);

select ok(
  pg_catalog.obj_description('app.company_funding_rounds'::regclass, 'pg_class')
    !~ 'Not yet read',
  'the funding rounds table comment no longer says nothing reads it'
);

-- ---------------------------------------------------------------------------
-- The migration's one-off ageing statement: a snapshot with none of the four
-- fields is backdated past the 30-day freshness window; one that has any of
-- them is left alone. The statement is repeated here against fresh rows.
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.company_facts (
  provider_company_id, name, snapshot_observed_at
) values
  ('181010', null, pg_catalog.transaction_timestamp()),
  ('181011', 'Synthetic Named Co', pg_catalog.transaction_timestamp());

update app.company_facts
set snapshot_observed_at = least(
      snapshot_observed_at,
      pg_catalog.transaction_timestamp() - interval '31 days'
    )
where provider_company_id in ('181010', '181011')
  and snapshot_observed_at is not null
  and name is null
  and headcount_total is null
  and last_round_type is null
  and last_fundraise_on is null;

reset role;

select ok(
  (select snapshot_observed_at from app.company_facts where provider_company_id = '181010')
    < pg_catalog.transaction_timestamp() - interval '30 days'
  and (select snapshot_observed_at from app.company_facts where provider_company_id = '181011')
    >= pg_catalog.transaction_timestamp(),
  'the ageing statement backdates only snapshots with none of the four fields'
);

-- ---------------------------------------------------------------------------
-- Write side: the existing doors already store the four fields and the
-- rounds; the read now returns them.
-- ---------------------------------------------------------------------------

set local role provena_migrator;

insert into app.job_runs (
  id, job_type, workload_lane, subject_type, subject_id, status,
  attempt_number, idempotency_key, input_json, correlation_id,
  claim_token, lease_expires_at
) values (
  '00000000-0000-4000-8000-000000181100', 'execute-sourcing-scan-v1', 'bulk',
  'sourcing_run', '00000000-0000-4000-8000-000000181101',
  'processing'::app.work_status, 1, 'company-facts-stage-size-write', '{}'::jsonb,
  '00000000-0000-4000-8000-000000181102',
  '00000000-0000-4000-8000-000000181103',
  pg_catalog.transaction_timestamp() + interval '5 minutes'
);

reset role;

set local role provena_worker;
select private.record_company_fact_snapshots(
  '00000000-0000-4000-8000-000000181100'::uuid,
  '00000000-0000-4000-8000-000000181103'::uuid,
  '[{
    "providerCompanyId": 181020,
    "name": "Synthetic Written Co",
    "logoUrl": "https://media.example.invalid/company.jpg",
    "yearFounded": 2018,
    "headcountTotal": 75,
    "lastRoundType": "series_b",
    "lastFundraiseOn": "2023-09-01",
    "headcountGrowth12mBp": 1500
  }]'::jsonb
) as written_snapshots
\gset
select private.record_company_history(
  '00000000-0000-4000-8000-000000181100'::uuid,
  '00000000-0000-4000-8000-000000181103'::uuid,
  181020,
  '[{"observedOn": "2023-01-02", "headcount": 60}]'::jsonb,
  '[{"announcedOn": "2021-04-01", "roundType": "series_a", "amountUsd": 5000000}]'::jsonb,
  'complete'
) as written_history
\gset
select pg_catalog.to_jsonb(loaded) - 'provider_company_id' - 'snapshot_observed_at'
  - 'year_founded' - 'acquisition_status' - 'ipo_on' - 'total_investment_usd'
  - 'headcount_growth_12m_bp' - 'history_status' - 'history_points' as written_read
from private.load_company_facts(array[181020]::bigint[]) as loaded
\gset
reset role;

select is(:'written_snapshots'::integer, 1, 'record_company_fact_snapshots writes the snapshot');
select is((select logo_url from app.company_facts where provider_company_id='181020'),'https://media.example.invalid/company.jpg','company snapshots retain the provider logo');

select is(:'written_history'::text, 'recorded', 'record_company_history writes the history and the round');

select is(
  :'written_read'::jsonb,
  '{
    "name": "Synthetic Written Co",
    "headcount_total": 75,
    "last_round_type": "series_b",
    "last_fundraise_on": "2023-09-01",
    "funding_rounds": [
      {"announcedOn": "2021-04-01", "roundType": "series_a", "amountUsd": 5000000}
    ]
  }'::jsonb,
  'what the existing write doors stored is what load_company_facts returns'
);

select * from finish();
rollback;
