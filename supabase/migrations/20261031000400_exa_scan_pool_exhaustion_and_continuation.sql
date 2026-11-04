begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-485. The scan pipeline runs an Exa version through the doors PRO-481
-- added, and three of them stop short of what a query-plan run needs:
--
--   * claim_sourcing_run_page_v2 never answers pool_exhausted for an
--     exa_search run, so a plan that ran out of new people ended in page_cap
--     or credit_cap, and it numbered a page's variant by its ordinal, which is
--     wrong for a run that continues another from a later variant. A stop also
--     carries no spec, so the worker could not tell whether judgement follows.
--   * request_sourcing_run_unchecked refused every parent run for an
--     exa_search request, so "Find more" had nothing to continue.
--   * An evaluation job holds no job-level claim for the worker's fenced
--     system-turn door, so the turn that says judging began is written here.
--   * A request that may have been billed is lost without a settlement when
--     the worker crashes or its lease expires, and three doors then end the
--     page as ambiguous (the re-claim, the lease_expired answer of the
--     settlement and the dead letter) without charging it. They charge the
--     variant's projected price, or the cost the worker reports, once.
--   * The settlement priced an ambiguous page at the variant its ordinal
--     names, but a continuation child numbers its variants from the parent's
--     cursor, so it reads the page's own variant index (cursor_in).
--
-- Each definition is derived from the one the database holds, and a patch
-- refuses to run unless its marker occurs exactly as many times as expected,
-- so a changed definition fails the migration instead of being half-patched.
-- A run's variant index is the page's cursor_in (the index as text): the
-- previous page's index plus one, or the run's own starting variant for its
-- first page. cursor_out records the same next index for Find more.

-- Charges a dispatched Exa page that is being ended without a settlement,
-- once. The page keeps its status: the caller (or a later re-claim) ends it.
-- A page that already carries a cost is left alone, so a re-claim after a
-- lease_expired answer, or a late report after a re-claim, never charges twice.
create function private.charge_lost_exa_scan_page(
  p_job_id uuid,
  p_page_id uuid,
  p_cost_micro_usd bigint,
  p_outcome text
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  page_record app.sourcing_run_pages%rowtype;
  variant_value jsonb;
  charged_cost bigint;
begin
  if p_job_id is null or p_page_id is null
    or p_outcome is null
    or p_outcome not in ('persisted', 'failed', 'ambiguous')
    or coalesce(p_cost_micro_usd, 0) < 0
  then
    return;
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.job_run_id = p_job_id
  for update;

  if run_record.id is null
    or run_record.source::pg_catalog.text <> 'exa_search'
  then
    return;
  end if;

  select page_row.* into page_record
  from app.sourcing_run_pages as page_row
  where page_row.id = p_page_id
    and page_row.sourcing_run_id = run_record.id
    and page_row.status = 'dispatched'
    and page_row.cost_micro_usd is null
  for update;

  if page_record.id is null then
    return;
  end if;

  -- The cost the worker reports, else the price of the variant: a refused
  -- request (a failed outcome with no cost) is free, any other may be billed.
  charged_cost := p_cost_micro_usd;
  if charged_cost is null and p_outcome <> 'failed' then
    select version_row.query_plan_json -> 'variants'
      -> coalesce(page_record.cursor_in::integer, page_record.page_ordinal - 1)
    into variant_value
    from app.strategy_versions as version_row
    where version_row.id = run_record.strategy_version_id;
    charged_cost := private.exa_variant_price_micro_usd(variant_value);
  end if;

  if charged_cost is null then
    return;
  end if;

  update app.sourcing_run_pages as page_row
  set cost_micro_usd = charged_cost
  where page_row.id = page_record.id;

  update app.sourcing_runs as run_row
  set cost_micro_usd = run_row.cost_micro_usd + charged_cost
  where run_row.id = run_record.id;
end
$function$;

comment on function private.charge_lost_exa_scan_page(uuid, uuid, bigint, text) is
  'PRO-485: charges the dollar cost of a dispatched exa_search page that is ending without a settlement (a re-claim after a lost worker, a lease_expired settlement, the dead letter), once: the reported cost, else the variant''s projected price. Internal: no runtime role can execute it.';

revoke all privileges on function private.charge_lost_exa_scan_page(uuid, uuid, bigint, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

do $patch_exa_scan_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      -- A claimed page that is claimed again keeps its own variant.
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$      case when is_exa then page_record.page_ordinal - 1 end,
      case when is_exa then version_record.query_plan_json -> 'variants'
        -> (page_record.page_ordinal - 1) end;$m$,
        $r$      case when is_exa then coalesce(page_record.cursor_in::integer, page_record.page_ordinal - 1) end,
      case when is_exa then version_record.query_plan_json -> 'variants'
        -> coalesce(page_record.cursor_in::integer, page_record.page_ordinal - 1) end;$r$,
        1),
      -- A stop reaches an Exa run's worker with the pinned spec, which says
      -- whether a judgement stage follows the scan.
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$      null::text, null::jsonb, new_claim_token, new_lease_expires_at,
      computed_stop_reason, null::timestamptz, null::date, null::integer,$m$,
        $r$      null::text,
      case when is_exa then (
        select version_row.filters_json
        from app.strategy_versions as version_row
        where version_row.id = run_record.strategy_version_id
      ) end,
      new_claim_token, new_lease_expires_at,
      computed_stop_reason, null::timestamptz, null::date, null::integer,$r$,
        1),
      -- An Exa run is exhausted once its previous page said so, whatever caps
      -- remain.
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$  if computed_stop_reason is null and max_ordinal_value > 0 and not is_exa then$m$,
        $r$  if computed_stop_reason is null and max_ordinal_value > 0 and is_exa then
    select page_row.* into previous_page
    from app.sourcing_run_pages as page_row
    where page_row.sourcing_run_id = run_record.id
      and page_row.page_ordinal = max_ordinal_value;
    if previous_page.cursor_state = 'provider_exhausted' then
      computed_stop_reason := 'pool_exhausted';
    end if;
  end if;

  if computed_stop_reason is null and max_ordinal_value > 0 and not is_exa then$r$,
        1),
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$  projected_cost_value bigint;$m$,
        $r$  projected_cost_value bigint;
  variant_index_value integer;$r$,
        1),
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$    variant_value := version_record.query_plan_json -> 'variants'
      -> (p_page_ordinal - 1);$m$,
        $r$    variant_index_value := case when max_ordinal_value = 0
      then coalesce((run_record.provider_cursor_json ->> 'variantIndex')::integer, 0)
      else coalesce(previous_page.cursor_in::integer, previous_page.page_ordinal - 1) + 1 end;
    variant_value := version_record.query_plan_json -> 'variants'
      -> variant_index_value;$r$,
        1),
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$    run_record.provider_cursor_json ->> 'cursor', 'claimed'$m$,
        $r$    case when is_exa then variant_index_value::pg_catalog.text
      else run_record.provider_cursor_json ->> 'cursor' end, 'claimed'$r$,
        1),
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$    case when is_exa then p_page_ordinal - 1 end,$m$,
        $r$    case when is_exa then variant_index_value end,$r$,
        1),
      -- A page found dispatched at a re-claim was lost after its request may
      -- have been billed.
      ('private.claim_sourcing_run_page_v2(uuid, integer)',
        $m$      update app.sourcing_run_pages
      set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
        failure_code = 'sourcing_search_outcome_unknown'
      where id = page_record.id;$m$,
        $r$      perform private.charge_lost_exa_scan_page(
        job_record.id, page_record.id, null, 'ambiguous'
      );
      update app.sourcing_run_pages
      set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
        failure_code = 'sourcing_search_outcome_unknown'
      where id = page_record.id;$r$,
        1),
      -- A settlement whose lease ran out still records the cost its worker
      -- already knows.
      ('private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)',
        $m$    return query select 'lease_expired'::text, null::integer, null::integer,
      null::integer, null::integer;$m$,
        $r$    perform private.charge_lost_exa_scan_page(
      p_job_id, p_page_id, p_cost_micro_usd, p_outcome
    );
    return query select 'lease_expired'::text, null::integer, null::integer,
      null::integer, null::integer;$r$,
        1),
      -- A continuation child numbers its variants from the parent's cursor, so
      -- the page's own variant index prices it, not its ordinal.
      ('private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)',
        $m$    select version_row.query_plan_json -> 'variants'
      -> (page_record.page_ordinal - 1)
    into variant_value$m$,
        $r$    select version_row.query_plan_json -> 'variants'
      -> coalesce(page_record.cursor_in::integer, page_record.page_ordinal - 1)
    into variant_value$r$,
        1),
      ('private.dead_letter_sourcing_scan(uuid, text)',
        $m$        update app.sourcing_run_pages
        set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
          failure_code = 'sourcing_search_outcome_unknown'
        where id = page_record.id;$m$,
        $r$        perform private.charge_lost_exa_scan_page(
          p_job_id, page_record.id, null, 'ambiguous'
        );
        update app.sourcing_run_pages
        set status = 'ambiguous', settled_at = pg_catalog.transaction_timestamp(),
          failure_code = 'sourcing_search_outcome_unknown'
        where id = page_record.id;$r$,
        1),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$  effective_cost_cap bigint;$m$,
        $r$  effective_cost_cap bigint;
  newest_exa_run app.sourcing_runs%rowtype;
  variant_start integer := 0;
  plan_length integer;$r$,
        1),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$  if p_parent_run_id is not null and (is_exa or not is_checklist) then$m$,
        $r$  if p_parent_run_id is not null and not is_exa and not is_checklist then$r$,
        1),
      -- Find more on an Exa run continues the thread's newest search from the
      -- next variant of the plan it was approved with.
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$  if p_parent_run_id is not null then
    select run_row.* into newest_crust_run$m$,
        $r$  if p_parent_run_id is not null and is_exa then
    select run_row.* into newest_exa_run
    from app.sourcing_runs as run_row
    where run_row.strategy_id = strategy_record.id
      and run_row.status <> 'cancelled'::app.run_status
      and run_row.source = 'exa_search'::app.run_source
    order by run_row.run_number desc
    limit 1
    for update;

    if newest_exa_run.id is distinct from p_parent_run_id
      or newest_exa_run.status is distinct from 'completed'::app.run_status
      or newest_exa_run.strategy_version_id is distinct from p_version_id
      or coalesce(newest_exa_run.provider_cursor_json ->> 'state', '')
        not in ('more_available', 'provider_exhausted')
    then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    plan_length := pg_catalog.jsonb_array_length(query_plan_value -> 'variants');

    -- A run that exhausted its plan or its pool has no cursor; one that
    -- stopped with variants left holds the index of the next.
    if newest_exa_run.provider_cursor_json ->> 'state'
        is distinct from 'more_available'
      or newest_exa_run.provider_cursor_json ->> 'cursor' is null
    then
      return query select 'plan_exhausted'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid,
        null::uuid;
      return;
    end if;

    if newest_exa_run.provider_cursor_json ->> 'cursor' !~ '^[0-9]{1,3}$' then
      return query select 'continuation_unavailable'::text, null::uuid,
        null::uuid, null::integer, role_record.id, company_record.id, false,
        null::uuid, null::uuid;
      return;
    end if;

    variant_start := (newest_exa_run.provider_cursor_json ->> 'cursor')::integer;

    if variant_start >= plan_length then
      return query select 'plan_exhausted'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid,
        null::uuid;
      return;
    end if;

    if p_provider_query is distinct from newest_exa_run.provider_query_json then
      return query select 'pool_changed'::text, null::uuid, null::uuid,
        null::integer, role_record.id, company_record.id, false, null::uuid,
        null::uuid;
      return;
    end if;

    -- The child may spend its own cap on the variants that are left.
    effective_variant_cap := least(
      coalesce(p_query_variant_cap, 25), plan_length - variant_start
    );
    stored_pool_as_of_date := coalesce(
      newest_exa_run.pool_as_of_date, p_pool_as_of_date
    );
    stored_lineage_root := coalesce(
      newest_exa_run.lineage_root_run_id, newest_exa_run.id
    );
    carried_cursor_json := null;

    select pg_catalog.count(*)::integer into carried_count_value
    from app.sourcing_run_results as result_row
    where result_row.sourcing_run_id = newest_exa_run.id;

    select coalesce(
      pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'id', merged.requirement_id, 'passedCount', merged.total
        )
      ),
      '[]'::jsonb
    ) into carried_pass_counts_value
    from (
      select combined.element ->> 'id' as requirement_id,
        pg_catalog.sum((combined.element ->> 'passedCount')::integer) as total
      from (
        select pg_catalog.jsonb_array_elements(
          coalesce(
            newest_exa_run.carried_requirement_pass_counts_json, '[]'::jsonb
          )
        ) as element
        union all
        select pg_catalog.jsonb_array_elements(page_row.requirement_pass_counts_json) as element
        from app.sourcing_run_pages as page_row
        where page_row.sourcing_run_id = newest_exa_run.id
          and page_row.status = 'persisted'
      ) as combined
      group by combined.element ->> 'id'
    ) as merged;
  elsif p_parent_run_id is not null then
    select run_row.* into newest_crust_run$r$,
        1),
      ('private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)',
        $m$pg_catalog.jsonb_build_object('schemaVersion', 1, 'variantIndex', 0)$m$,
        $r$pg_catalog.jsonb_build_object('schemaVersion', 1, 'variantIndex', variant_start)$r$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;
end
$patch_exa_scan_doors$;

comment on function private.claim_sourcing_run_page_v2(uuid, integer) is
  'PRO-481, PRO-485: claim_sourcing_run_page for either source. An exa_search page is one query variant (variant_index, query_variant), numbered from the previous page''s variant (cursor_in) or the run''s starting variant and kept as the page''s cursor_in. It stops with pool_exhausted once the previous page reported provider_exhausted, then with credit_cap when spend so far plus the variant''s projected price (7000 + max(0, numResults - 10) * 1000 micro-dollars) would pass the run''s cap and with page_cap past the run''s variant cap, and returns remaining_cost_micro_usd; its provider effect is recorded under provider_effect:exa. A stop on an Exa run also returns the pinned spec in spec_json.';

comment on function private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer) is
  'PRO-481, PRO-485: requests a search run of either source. An exa_search run needs a version carrying a query plan (outcome plan_missing otherwise), takes a cost cap of 100000 to 10000000 micro-dollars (default 2500000) and a query-variant cap bounded by the plan''s length, and may continue the thread''s newest completed exa_search run from the next variant of its plan (continuation_unavailable when that run is not the newest, not completed, or on another version; plan_exhausted when it reports no variant left). A crust_search run takes neither cap.';

-- The scan writes its own lifecycle turns, fenced by its claim. An evaluation
-- job holds no job-level claim, so the turn that says judging started is
-- written here instead, once per run, when the evaluation begins.
create function private.write_sourcing_system_turn(
  p_run_id uuid,
  p_components jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  run_record app.sourcing_runs%rowtype;
  role_record app.roles%rowtype;
  entry_digest text;
  new_turn_id uuid;
begin
  if p_run_id is null or p_components is null
    or not private.sourcing_chat_components_are_valid(p_components)
    or pg_catalog.jsonb_array_length(p_components) <> 1
    or p_components -> 0 ->> 'kind' <> 'run_status'
  then
    raise exception using errcode = '22023',
      message = 'Sourcing system turn input is invalid.';
  end if;

  select run_row.* into run_record
  from app.sourcing_runs as run_row
  where run_row.id = p_run_id
    and private.is_search_run_source(run_row.source);

  if run_record.id is null then
    return null;
  end if;

  select role_row.* into role_record
  from app.roles as role_row
  where role_row.id = run_record.role_id;

  entry_digest := pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_components::pg_catalog.text, 'UTF8'), 'sha256'),
    'hex');

  insert into app.sourcing_chat_turns (
    id, role_id, company_id, strategy_id, member_message, agent_reply, status,
    progress_label, kind, role_brain_version_id, company_brain_version_id,
    correlation_id, created_by_member_id, completed_at, turn_intent,
    envelope_version, components_json, system_run_id, system_entry_digest
  ) values (
    pg_catalog.gen_random_uuid(), run_record.role_id, role_record.company_id,
    run_record.strategy_id, null, 'Run update.', 'succeeded', 'queued',
    'message', run_record.role_brain_version_id,
    run_record.company_brain_version_id, run_record.correlation_id,
    run_record.requested_by_member_id, pg_catalog.transaction_timestamp(),
    'system', 6, p_components, run_record.id, entry_digest
  )
  on conflict (system_run_id, system_entry_digest)
    where system_run_id is not null do nothing
  returning id into new_turn_id;

  if new_turn_id is null then
    select turn_row.id into new_turn_id
    from app.sourcing_chat_turns as turn_row
    where turn_row.system_run_id = run_record.id
      and turn_row.system_entry_digest = entry_digest;
  end if;

  return new_turn_id;
end
$function$;

comment on function private.write_sourcing_system_turn(uuid, jsonb) is
  'PRO-485: writes one run lifecycle entry (a single run_status component) in the run''s thread from inside a database door, recording a repeated transition of the same run once. Internal: the worker records its own entries through record_sourcing_system_turn, fenced by its claim.';

revoke all privileges on function private.write_sourcing_system_turn(uuid, jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

do $patch_exa_evaluation_turn$
declare
  definition text;
  marker text := $m$  return query select 'claimed'::text, run_record.id, cohort_count;$m$;
  occurrences integer;
begin
  select pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure
  ) into strict definition;
  occurrences := (pg_catalog.length(definition)
    - pg_catalog.length(pg_catalog.replace(definition, marker, '')))
    / pg_catalog.length(marker);
  if occurrences <> 1 then
    raise exception 'Unexpected definition of begin_sourcing_run_evaluation_unchecked: found % occurrences of the claimed return.',
      occurrences;
  end if;
  execute pg_catalog.replace(definition, marker, $r$  if run_record.source::pg_catalog.text = 'exa_search' then
    perform private.write_sourcing_system_turn(
      run_record.id,
      pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
        'kind', 'run_status',
        'runId', run_record.id,
        'steps', pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
          'code', 'judging',
          'detailCount', (
            select pg_catalog.count(*)::integer
            from app.sourcing_run_results as awaiting_row
            where awaiting_row.sourcing_run_id = run_record.id
              and awaiting_row.eligibility = 'awaiting_judgement'
          )
        ))
      ))
    );
  end if;
  return query select 'claimed'::text, run_record.id, cohort_count;$r$);
end
$patch_exa_evaluation_turn$;

do $check$
declare
  claim_definition text;
  request_definition text;
  evaluation_definition text;
begin
  claim_definition := pg_catalog.pg_get_functiondef(
    'private.claim_sourcing_run_page_v2(uuid, integer)'::pg_catalog.regprocedure);
  request_definition := pg_catalog.pg_get_functiondef(
    'private.request_sourcing_run_unchecked(uuid, uuid, uuid, uuid, bigint, integer, jsonb, text, uuid, integer, bigint, uuid, date, uuid, text, bigint, integer)'::pg_catalog.regprocedure);
  evaluation_definition := pg_catalog.pg_get_functiondef(
    'private.begin_sourcing_run_evaluation_unchecked(uuid)'::pg_catalog.regprocedure);
  if pg_catalog.strpos(claim_definition, 'variant_index_value') = 0 then
    raise exception 'claim_sourcing_run_page_v2 does not number an Exa variant';
  end if;
  if pg_catalog.strpos(claim_definition, 'charge_lost_exa_scan_page') = 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.dead_letter_sourcing_scan(uuid, text)'::pg_catalog.regprocedure),
      'charge_lost_exa_scan_page') = 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.settle_sourcing_run_page(uuid, uuid, uuid, text, integer, bigint, text, text, integer, text, jsonb, bigint, integer)'::pg_catalog.regprocedure),
      'charge_lost_exa_scan_page') = 0
  then
    raise exception 'A door that ends a lost Exa page does not charge it';
  end if;
  if pg_catalog.strpos(request_definition, 'newest_exa_run') = 0 then
    raise exception 'request_sourcing_run_unchecked does not continue an Exa run';
  end if;
  if pg_catalog.strpos(evaluation_definition, 'write_sourcing_system_turn') = 0 then
    raise exception 'begin_sourcing_run_evaluation_unchecked does not record the judging turn';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row
      on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname = 'write_sourcing_system_turn'
  ) then
    raise exception 'write_sourcing_system_turn is missing';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- PRO-488. The chat approves, activates and continues an Exa version, and four
-- doors read a query-plan version as a Crust one:
--
--   * set_sourcing_strategy_approval, load_role_sourcing_activation and
--     activate_role_for_sourcing call a version empty when its `filters` array
--     is empty or absent. A checklist v2 version has no `filters`: its search
--     is `queryPlan.variants`. Every v2 version was refused as strategy_empty,
--     so no Exa proposal could be approved or its Role activated.
--   * load_sourcing_workspace_v2 reports `findMore.available` for a Crust run
--     only, so the chat could never tell whether an Exa run has a variant left.
--     For an Exa run it is true when the run completed on the approved current
--     version and its cursor still holds a variant of the plan, which is the
--     rule request_sourcing_run_unchecked applies. A dollar cap the run stopped
--     at does not decide it: a continuation is a run with a cap of its own.
-- ---------------------------------------------------------------------------

do $patch_exa_chat_doors$
declare
  patch record;
  definition text;
  occurrences integer;
begin
  for patch in
    select * from (values
      ('private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid)',
        $m$    select pg_catalog.jsonb_array_length(version_row.filters_json -> 'filters')$m$,
        $r$    select case
      when pg_catalog.jsonb_typeof(version_row.filters_json -> 'queryPlan' -> 'variants') = 'array'
        then pg_catalog.jsonb_array_length(version_row.filters_json -> 'queryPlan' -> 'variants')
      else pg_catalog.jsonb_array_length(version_row.filters_json -> 'filters')
    end$r$,
        1),
      ('private.load_role_sourcing_activation(uuid, uuid, uuid, uuid)',
        $m$    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'$m$,
        $r$    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'queryPlan' -> 'variants')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'queryPlan' -> 'variants')
      when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'$r$,
        1),
      ('private.activate_role_for_sourcing(uuid, uuid, uuid, bigint, text, uuid, uuid, uuid, uuid, uuid, bigint, uuid, uuid)',
        $m$    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'$m$,
        $r$    when case when pg_catalog.jsonb_typeof(version_record.filters_json -> 'queryPlan' -> 'variants')='array'
      then pg_catalog.jsonb_array_length(version_record.filters_json -> 'queryPlan' -> 'variants')
      when pg_catalog.jsonb_typeof(version_record.filters_json -> 'filters')='array'$r$,
        1),
      ('private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)',
        $m$        and run_row.source = 'crust_search'::app.run_source
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'$m$,
        $r$        and private.is_search_run_source(run_row.source)
        and run_row.provider_cursor_json ->> 'cursor' is not null
        and run_row.provider_cursor_json ->> 'state' = 'more_available'
        and case
          when run_row.source::pg_catalog.text <> 'exa_search' then true
          when run_row.provider_cursor_json ->> 'cursor' !~ '^[0-9]{1,3}$' then false
          else (run_row.provider_cursor_json ->> 'cursor')::integer < coalesce((
            select pg_catalog.jsonb_array_length(plan_version.query_plan_json -> 'variants')
            from app.strategy_versions as plan_version
            where plan_version.id = run_row.strategy_version_id
          ), 0)
        end$r$,
        1),
      ('private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)',
        $m$        when run_row.source is distinct from 'crust_search'::app.run_source then 'no_cursor'$m$,
        $r$        when not private.is_search_run_source(run_row.source) then 'no_cursor'$r$,
        1)
    ) as patches(signature, marker, replacement, expected_occurrences)
  loop
    select pg_catalog.pg_get_functiondef(patch.signature::pg_catalog.regprocedure)
    into strict definition;
    occurrences := (pg_catalog.length(definition)
      - pg_catalog.length(pg_catalog.replace(definition, patch.marker, '')))
      / pg_catalog.length(patch.marker);
    if occurrences <> patch.expected_occurrences then
      raise exception 'Unexpected definition of %: found % occurrences of the marker %.',
        patch.signature, occurrences, patch.marker;
    end if;
    execute pg_catalog.replace(definition, patch.marker, patch.replacement);
  end loop;

  if pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.load_sourcing_workspace_v2(uuid, uuid, uuid, uuid)'::pg_catalog.regprocedure),
      'plan_version') = 0
    or pg_catalog.strpos(
      pg_catalog.pg_get_functiondef(
        'private.set_sourcing_strategy_approval(uuid, uuid, uuid, bigint, uuid, boolean, uuid, uuid)'::pg_catalog.regprocedure),
      'queryPlan') = 0
  then
    raise exception 'The chat doors do not read a query plan';
  end if;
end
$patch_exa_chat_doors$;

-- Additive: the doors keep their signatures and shapes, and the deployed
-- worker never reaches them, so the ledger floor stays where it is. The
-- worker that calls them needs this revision.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261031000400', '20261031000300', null);

reset search_path;
reset role;

commit;
