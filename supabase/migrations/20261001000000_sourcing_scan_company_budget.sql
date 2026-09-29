begin;

set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- S7 (PRO-306): bound a scan page's company-facts spend to the run's own
-- credit cap.
--
-- `claim_sourcing_run_page` compared the cap before each *next* page, but
-- `ensureCompanyFacts` had no budget of its own: one page could reserve up to
-- 25 history companies (~2 credits each, ~50 credits) plus snapshots limited
-- only by a 120 s deadline, so a 30-credit run could overshoot its cap by a
-- multiple before the following claim noticed. The claim now also returns
-- `remaining_credit_milli` on both `page` outcomes -- the headroom the cap
-- leaves *before* this page's people search: cap minus people-search spend,
-- minus company-facts spend, minus the price of every persisted page whose
-- cost the provider never reported. The worker subtracts this page's own
-- people-search cost (its reported spend, else the conservative
-- page_size x 30 estimate the credit_cap check already prices unknown pages
-- at) and gives the remainder to `ensureCompanyFacts` as its budget. The
-- cap-check arithmetic moves into `sourcing_scan_credit_projection` so the
-- stop decision and the budget can never drift apart.
--
-- `claim_sourcing_run_page` changes its RETURNS TABLE shape, so it is dropped
-- and recreated (S5a's precedent); grants are restated.
-- ---------------------------------------------------------------------------

-- Internal helper (no runtime grant): the per-page price and the headroom
-- left before that price, over the run's persisted pages.
create function private.sourcing_scan_credit_projection(p_run_id uuid)
returns table (price_milli bigint, headroom_milli bigint)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  price_value bigint;
  unknown_pages integer;
begin
  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.id = p_run_id;

  if run_record.id is null then
    return;
  end if;

  select
    greatest(
      coalesce(pg_catalog.max(page_row.credits_used_milli), 0),
      run_record.page_size::bigint * 30
    ),
    pg_catalog.count(*) filter (where page_row.credits_used_milli is null)
  into price_value, unknown_pages
  from app.sourcing_run_pages as page_row
  where page_row.sourcing_run_id = run_record.id
    and page_row.status = 'persisted';

  if price_value is null or price_value = 0 then
    price_value := run_record.page_size::bigint * 30;
  end if;
  unknown_pages := coalesce(unknown_pages, 0);

  return query select
    price_value,
    run_record.credit_cap_milli
      - coalesce(run_record.credits_used_milli, 0)
      - coalesce(run_record.company_credits_used_milli, 0)
      - unknown_pages::bigint * price_value;
end
$function$;

comment on function private.sourcing_scan_credit_projection(uuid) is
  'S7 (PRO-306). Internal. Returns the conservative per-page price (the largest reported page cost, floored at page_size x 30 milli-credits) and the credit-cap headroom left before that price: cap minus people-search spend, minus company-facts spend, minus the price of every persisted page with no reported cost. claim_sourcing_run_page stops on credit_cap when the headroom cannot cover one more price.';

create function private.sourcing_scan_remaining_credit_milli(p_run_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce(
    greatest(
      0::bigint,
      least(projection.headroom_milli, 2147483647::bigint)
    ),
    0
  )::integer
  from private.sourcing_scan_credit_projection(p_run_id) as projection
$function$;

comment on function private.sourcing_scan_remaining_credit_milli(uuid) is
  'S7 (PRO-306). Internal. The credit-cap headroom before the page being claimed, in milli-credits, clamped to 0..2147483647. A paged run always has a cap; a missing run or cap reads 0, so nothing is spent.';

revoke all privileges on function
  private.sourcing_scan_credit_projection(uuid),
  private.sourcing_scan_remaining_credit_milli(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

-- A CREATE OR REPLACE cannot widen a RETURNS TABLE shape; drop first.
drop function private.claim_sourcing_run_page(uuid, integer);

create function private.claim_sourcing_run_page(
  p_job_id uuid,
  p_page_ordinal integer
)
returns table (
  outcome text,
  job_id uuid,
  run_id uuid,
  role_id uuid,
  company_id uuid,
  page_id uuid,
  page_ordinal integer,
  page_size smallint,
  cursor_in text,
  spec_json jsonb,
  claim_token uuid,
  lease_expires_at timestamptz,
  stop_reason text,
  next_eligible_at timestamptz,
  pool_as_of_date date,
  remaining_credit_milli integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  job_record app.job_runs%rowtype;
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  company_record app.companies%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  previous_page app.sourcing_run_pages%rowtype;
  version_record app.strategy_versions%rowtype;
  max_ordinal_value integer;
  new_claim_token uuid;
  new_lease_expires_at timestamptz;
  new_page_id uuid;
  admission jsonb;
  gate_next_eligible_at timestamptz;
  computed_stop_reason text;
  price_value bigint;
  headroom_value bigint;
  known_sum bigint;
  total_credits bigint;
  effect_key text;
  effect_result record;
begin
  if p_job_id is null or p_page_ordinal is null or p_page_ordinal <= 0 then
    return query select 'not_found'::text, null::uuid, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date, null::integer;
    return;
  end if;

  select job_row.* into job_record
  from app.job_runs as job_row
  where job_row.id = p_job_id
    and job_row.job_type = 'execute-sourcing-scan-v1'
    and job_row.subject_type = 'sourcing_run'
  for update;

  if job_record.id is null then
    return query select 'not_found'::text, p_job_id, null::uuid, null::uuid,
      null::uuid, null::uuid, null::integer, null::smallint, null::text,
      null::jsonb, null::uuid, null::timestamptz, null::text, null::timestamptz,
      null::date, null::integer;
    return;
  end if;

  if job_record.status in (
    'succeeded'::app.work_status, 'failed'::app.work_status,
    'dead_lettered'::app.work_status, 'cancelled'::app.work_status
  ) then
    return query select 'already_settled'::text, job_record.id, null::uuid,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = job_record.id
  for update;

  if run_record.id is null
    or run_record.status not in ('queued'::app.run_status, 'running'::app.run_status)
  then
    return query select 'already_settled'::text, job_record.id,
      run_record.id, null::uuid, null::uuid, null::uuid, null::integer,
      null::smallint, null::text, null::jsonb, null::uuid, null::timestamptz,
      null::text, null::timestamptz, null::date, null::integer;
    return;
  end if;

  select c.* into company_record from app.companies c
    join app.roles r on r.company_id = c.id where r.id = run_record.role_id
    for share of c;
  select r.* into role_record from app.roles r
    where r.id = run_record.role_id and r.company_id = company_record.id
    for share;

  if role_record.status is distinct from 'active'::app.role_status
    or company_record.status is distinct from 'active'::app.company_status
  then
    if job_record.status in ('pending'::app.work_status, 'processing'::app.work_status)
      and run_record.status in ('queued'::app.run_status, 'running'::app.run_status)
    then
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'role_inactive', run_record.credits_used_milli
      );
    end if;
    return query select 'role_inactive'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
    return;
  end if;

  if run_record.status = 'queued'::app.run_status then
    if p_page_ordinal <> 1 then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer;
      return;
    end if;

    update app.job_runs as job_row
    set status = 'processing'::app.work_status,
      started_at = coalesce(job_row.started_at, pg_catalog.transaction_timestamp()),
      heartbeat_at = pg_catalog.transaction_timestamp(),
      error_code = null,
      execution_attempt_count = job_row.execution_attempt_count + 1
    where job_row.id = job_record.id;

    update app.sourcing_runs as run_row
    set status = 'running'::app.run_status,
      started_at = coalesce(run_row.started_at, pg_catalog.transaction_timestamp())
    where run_row.id = run_record.id;

    job_record.status := 'processing'::app.work_status;
    run_record.status := 'running'::app.run_status;
  end if;

  select coalesce(pg_catalog.max(page_row.page_ordinal), 0)
  into max_ordinal_value
  from app.sourcing_run_pages as page_row
  where page_row.sourcing_run_id = run_record.id;

  if p_page_ordinal <= max_ordinal_value then
    select page_row.* into page_record
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = p_page_ordinal
    for update;

    if page_record.id is null then
      return query select 'not_found'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer;
      return;
    end if;

    if page_record.status = 'persisted' then
      return query select 'already_persisted'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer;
      return;
    end if;

    if page_record.status in ('failed', 'ambiguous') then
      return query select 'already_settled'::text, job_record.id,
        run_record.id, null::uuid, null::uuid, page_record.id, null::integer,
        null::smallint, null::text, null::jsonb, null::uuid,
        null::timestamptz, null::text, null::timestamptz, null::date, null::integer;
      return;
    end if;

    effect_key := 'v1|sourcing_scan_page|' || page_record.id::text;

    if page_record.status = 'dispatched' then
      perform private.mark_provider_effect_ambiguous(
        'provider_effect:crust', effect_key, 'worker_lost'
      );
      select sum(known.credits_used_milli) into known_sum
      from app.sourcing_run_pages as known
      where known.sourcing_run_id = run_record.id and known.status = 'persisted';
      total_credits := case
        when known_sum is null and run_record.credits_used_milli is null then null
        else coalesce(known_sum, run_record.credits_used_milli, 0)
      end;
      update app.sourcing_run_pages
      set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
        failure_code = 'sourcing_search_outcome_unknown'
      where id = page_record.id;
      perform private.settle_sourcing_run_failed(
        job_record.id, run_record.id, 'sourcing_search_outcome_unknown', total_credits
      );
      update app.sourcing_runs set stop_reason = 'failed' where id = run_record.id;
      return query select 'ambiguous'::text, job_record.id, run_record.id,
        null::uuid, null::uuid, page_record.id, null::integer, null::smallint,
        null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
        null::timestamptz, null::date, null::integer;
      return;
    end if;

    -- page_record.status = 'claimed': a crash between claim and dispatch.
    -- The page row is the authority, not the provider effect's own lease --
    -- claim_provider_effect is never called again.
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;

    select version_row.* into version_record
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;

    return query select 'page'::text, job_record.id, run_record.id,
      run_record.role_id, role_record.company_id, page_record.id,
      page_record.page_ordinal, run_record.page_size, page_record.cursor_in,
      version_record.filters_json, new_claim_token, new_lease_expires_at,
      null::text, null::timestamptz, run_record.pool_as_of_date,
      private.sourcing_scan_remaining_credit_milli(run_record.id);
    return;
  end if;

  if p_page_ordinal <> max_ordinal_value + 1 then
    return query select 'not_found'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      null::timestamptz, null::date, null::integer;
    return;
  end if;

  -- A fresh next page. Stop decisions in order: target reached, pool
  -- exhausted, page cap, credit cap.
  computed_stop_reason := null;

  if run_record.match_count is not null
    and run_record.requested_match_count is not null
    and run_record.match_count >= run_record.requested_match_count
  then
    computed_stop_reason := 'target_reached';
  end if;

  if computed_stop_reason is null and max_ordinal_value > 0 then
    select page_row.* into previous_page
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = max_ordinal_value;
    if previous_page.cursor_state in ('provider_exhausted', 'unreported')
      or coalesce(previous_page.returned_count, 0) < run_record.page_size
    then
      computed_stop_reason := 'pool_exhausted';
    end if;
  end if;

  -- The page cap: ten pages of one hundred profiles each is ~1,000
  -- profiles, approximately the 30-credit default cap at the observed
  -- 0.03 credits/result rate (plan §12). The backstop when x-credits-used
  -- is missing.
  if computed_stop_reason is null and p_page_ordinal > 10 then
    computed_stop_reason := 'page_cap';
  end if;

  select projection.price_milli, projection.headroom_milli
  into price_value, headroom_value
  from private.sourcing_scan_credit_projection(run_record.id) as projection;

  if computed_stop_reason is null and headroom_value - price_value < 0 then
    computed_stop_reason := 'credit_cap';
  end if;

  if computed_stop_reason is not null then
    new_claim_token := pg_catalog.gen_random_uuid();
    new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
    update app.job_runs
    set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
      heartbeat_at = pg_catalog.transaction_timestamp()
    where id = job_record.id;
    return query select 'stop'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, new_claim_token, new_lease_expires_at,
      computed_stop_reason, null::timestamptz, null::date, null::integer;
    return;
  end if;

  new_page_id := pg_catalog.gen_random_uuid();

  admission := private.admit_crust_token_rate(new_page_id, 'search', 30, true);
  if admission ->> 'outcome' <> 'admitted' then
    gate_next_eligible_at := private.crust_discovery_timestamp(
      admission -> 'nextEligibleAt'
    );
    if gate_next_eligible_at is null then
      gate_next_eligible_at := pg_catalog.transaction_timestamp() + interval '2 minutes';
    end if;
    return query select 'waiting'::text, job_record.id, run_record.id,
      null::uuid, null::uuid, null::uuid, null::integer, null::smallint,
      null::text, null::jsonb, null::uuid, null::timestamptz, null::text,
      gate_next_eligible_at, null::date, null::integer;
    return;
  end if;

  insert into app.sourcing_run_pages (
    id, sourcing_run_id, page_ordinal, cursor_in, status
  ) values (
    new_page_id, run_record.id, p_page_ordinal,
    run_record.provider_cursor_json ->> 'cursor', 'claimed'
  );

  effect_key := 'v1|sourcing_scan_page|' || new_page_id::text;
  select * into effect_result
  from private.claim_provider_effect(
    'provider_effect:crust', effect_key, effect_key, 180
  );
  if effect_result.outcome <> 'claimed' then
    raise exception using errcode = '55000',
      message = 'Sourcing scan page effect admission unavailable.';
  end if;

  new_claim_token := pg_catalog.gen_random_uuid();
  new_lease_expires_at := pg_catalog.transaction_timestamp() + interval '180 seconds';
  update app.job_runs
  set claim_token = new_claim_token, lease_expires_at = new_lease_expires_at,
    heartbeat_at = pg_catalog.transaction_timestamp()
  where id = job_record.id;

  select version_row.* into version_record
  from app.strategy_versions as version_row
  where version_row.id = run_record.strategy_version_id;

  return query select 'page'::text, job_record.id, run_record.id,
    run_record.role_id, role_record.company_id, new_page_id, p_page_ordinal,
    run_record.page_size,
    run_record.provider_cursor_json ->> 'cursor', version_record.filters_json,
    new_claim_token, new_lease_expires_at, null::text, null::timestamptz,
    run_record.pool_as_of_date,
    private.sourcing_scan_remaining_credit_milli(run_record.id);
end
$function$;

comment on function private.claim_sourcing_run_page(uuid, integer) is
  'Worker-only. Claims, resumes or stops a checklist scan''s next page. Resume matrix: a claimed page is re-fenced and returned again; a dispatched page is settled ambiguous and the run failed; a persisted page reads already_persisted. A fresh page checks the stop decisions (target reached, pool exhausted, page cap, credit cap) before the token-rate gate, which may return waiting rather than failing the run. S5a (PRO-303): returns pool_as_of_date on a page claim so a continuation compiles at its inherited date rather than today. S7 (PRO-306): both page outcomes also return remaining_credit_milli, the cap headroom before this page''s people search, which the worker subtracts this page''s own search cost from to budget company-facts spend; every other outcome returns null for both.';

grant execute on function
  private.claim_sourcing_run_page(uuid, integer)
to provena_worker;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261001000000', '20261001000000', null);

reset search_path;
reset role;

commit;
