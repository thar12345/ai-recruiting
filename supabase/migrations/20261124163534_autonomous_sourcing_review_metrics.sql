begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-660. How well the autonomous review queue works: the share of the results Members were shown that
-- they approved, by cycle, by the judge's verdict, by the company's group, by the market signals its search
-- ran under and by the judge prompt or settings version, the reject sample reported on its own, and how long
-- Members take. Computed on read from the rows that already exist, as of a time and over a window: no table,
-- column, index or rollup is added, so nothing here is backed up, restored or projected.
--
-- Definitions (the page, the domain package and pgTAP suite 353 read the same ones).
--   Cycles in scope: created at or before the as-of time T and, with a window of W days, after T minus W
--     times 24 hours; one Role's, or every Role's.
--   J(r): the result's latest judged judgement created at or before T, newest first by time and id, the
--     queue door's own rule. The result is in scope when J(r)'s cycle is.
--   D(r): the decision as of T that no decision made at or before T supersedes. A replaced decision counts
--     once, as its replacement; with T between the two, it counts as the first. O(r): the result's original
--     decision (the one that supersedes nothing) made at or before T.
--   Queue-shown: J(r) is strong or maybe. Sample-shown: the result is a reject sample, J(r) is no and its
--     cycle drew the sample at or before T. The two are what PRO-651's cycle rows call shown (the cycle's
--     queued count plus its drawn samples) and, with the sample left out, what PRO-649's low approval
--     counters read as decided and approved: a decision is attributed to its judgement's cycle, and a result
--     is judged once, so J(r)'s cycle is the cycle of every decision of r. Suite 353 proves it for every cycle.
--   shown, decided, approved: the results in the set, those with a D(r), and those whose D(r) is approved.
--
-- Doors:
--   private.autonomous_sourcing_review_metric_rows(role, as-of, window start)  helper, no grant
--     One row per queue-shown or sample-shown result in scope, with the attributes the figures group by and
--     no note, quick pick, reason, person, snapshot, name or result, decision or judgement id.
--   private.load_autonomous_sourcing_review_metrics(actor, auth user, role, as-of, window days, split)  web
--     Reads only. The door is stable and takes no lock, so it waits for none and is waited for by none, and
--     it reads one snapshot. It writes no audit, outbox or idempotency row.
--
-- The company group is target_companies.source_group of the result's target. Nothing updates it after the
-- insert, it equals the persona's sourceGroup and the card's label, and it is the group the search ran
-- under; the Companies screen can rank a company under a later group, which these figures do not follow.
-- The settings split is by the cycle's policy_version_id and its version number alone: PRO-659 writes a new
-- immutable version for every operator change and each cycle pins one, so there is no override key.

-- ---------------------------------------------------------------------------
-- 0. Reliance check
-- ---------------------------------------------------------------------------

do $check$
begin
  if pg_catalog.to_regclass('app.autonomous_sourcing_results') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_judgements') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_review_decisions') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_cycles') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_searches') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_target_companies') is null
    or pg_catalog.to_regclass('app.autonomous_sourcing_policy_versions') is null
    or pg_catalog.to_regclass('app.ai_prompt_versions') is null
    or pg_catalog.to_regclass('app.members') is null
    or pg_catalog.to_regclass('app.roles') is null
    or pg_catalog.to_regclass('app.schema_revisions') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_cycle_decision_counts(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_cycle_review_counts(uuid)') is null
    or (select pg_catalog.count(*)
      from pg_catalog.pg_attribute as attribute_row
      where not attribute_row.attisdropped
        and ((attribute_row.attrelid = 'app.autonomous_sourcing_results'::pg_catalog.regclass
            and attribute_row.attname in ('reject_sample', 'search_id', 'target_company_id'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_review_decisions'::pg_catalog.regclass
            and attribute_row.attname in ('dwell_ms', 'decided_at', 'supersedes_decision_id',
              'decision', 'result_id'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_judgements'::pg_catalog.regclass
            and attribute_row.attname in ('result_id', 'cycle_id', 'status', 'verdict', 'created_at'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_cycles'::pg_catalog.regclass
            and attribute_row.attname in ('judgement_prompt_version_id', 'policy_version_id',
              'reject_sample_drawn_at', 'created_at', 'cycle_number'))
          or (attribute_row.attrelid = 'app.autonomous_sourcing_searches'::pg_catalog.regclass
            and attribute_row.attname = 'market_signal_kinds')
          or (attribute_row.attrelid = 'app.autonomous_sourcing_target_companies'::pg_catalog.regclass
            and attribute_row.attname = 'source_group')
          or (attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
            and attribute_row.attname = 'version_number')
          or (attribute_row.attrelid = 'app.ai_prompt_versions'::pg_catalog.regclass
            and attribute_row.attname = 'version_number'))) <> 22 then
    raise exception 'An object the autonomous sourcing review metrics rely on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)')
      is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)')
      is not null then
    raise exception 'The autonomous sourcing review metrics already exist.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. Helper: the shown results of a scope, with what the figures group by
-- ---------------------------------------------------------------------------

create function private.autonomous_sourcing_review_metric_rows(
  p_role_id uuid,
  p_as_of timestamptz,
  p_window_start timestamptz
)
returns table (
  role_id uuid,
  cycle_id uuid,
  cycle_number integer,
  judge_prompt_version_id uuid,
  policy_version_id uuid,
  population text,
  verdict text,
  source_group text,
  signal_kinds text[],
  current_decision text,
  has_original boolean,
  original_dwell_ms integer
)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    cycle_row.role_id,
    cycle_row.id,
    cycle_row.cycle_number,
    cycle_row.judgement_prompt_version_id,
    cycle_row.policy_version_id,
    case when judgement_row.verdict = 'no' then 'sample' else 'queue' end,
    judgement_row.verdict,
    target_row.source_group,
    search_row.market_signal_kinds,
    current_row.decision,
    original_row.id is not null,
    original_row.dwell_ms
  from app.autonomous_sourcing_results as result_row
  cross join lateral (
    select latest.*
    from app.autonomous_sourcing_judgements as latest
    where latest.result_id = result_row.id
      and latest.status = 'judged'
      and latest.created_at <= p_as_of
    order by latest.created_at desc, latest.id desc
    limit 1
  ) as judgement_row
  join app.autonomous_sourcing_cycles as cycle_row on cycle_row.id = judgement_row.cycle_id
  join app.autonomous_sourcing_target_companies as target_row
    on target_row.id = result_row.target_company_id
  join app.autonomous_sourcing_searches as search_row on search_row.id = result_row.search_id
  left join lateral (
    select decision_row.decision
    from app.autonomous_sourcing_review_decisions as decision_row
    where decision_row.result_id = result_row.id
      and decision_row.role_id = result_row.role_id
      and decision_row.decided_at <= p_as_of
      and not exists (
        select 1 from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id
          and later_row.decided_at <= p_as_of)
    order by decision_row.decided_at desc, decision_row.id desc
    limit 1
  ) as current_row on true
  left join lateral (
    select first_row.id, first_row.dwell_ms
    from app.autonomous_sourcing_review_decisions as first_row
    where first_row.result_id = result_row.id
      and first_row.role_id = result_row.role_id
      and first_row.supersedes_decision_id is null
      and first_row.decided_at <= p_as_of
    limit 1
  ) as original_row on true
  where (p_role_id is null or result_row.role_id = p_role_id)
    and cycle_row.created_at <= p_as_of
    and (p_window_start is null or cycle_row.created_at > p_window_start)
    and (judgement_row.verdict in ('strong', 'maybe')
      or (judgement_row.verdict = 'no'
        and result_row.reject_sample
        and cycle_row.reject_sample_drawn_at is not null
        and cycle_row.reject_sample_drawn_at <= p_as_of));
$function$;

-- ---------------------------------------------------------------------------
-- 2. Web read: the figures of a scope, split by one dimension
-- ---------------------------------------------------------------------------

create function private.load_autonomous_sourcing_review_metrics(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid,
  p_as_of timestamptz,
  p_window_days integer,
  p_split text
)
returns table (
  outcome text,
  metrics_json jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  window_start timestamptz;
  built_json jsonb;
begin
  if not exists (
    select 1 from app.members as member_row
    where member_row.id = p_actor_member_id
      and member_row.auth_user_id = p_actor_auth_user_id
      and member_row.status = 'active'::app.member_status
  ) then
    return query select 'actor_forbidden'::text, null::jsonb;
    return;
  end if;
  if p_as_of is null
    or (p_window_days is not null and p_window_days not in (30, 90, 365))
    or p_split is null
    or p_split not in ('none', 'judge_prompt', 'policy') then
    return query select 'invalid_request'::text, null::jsonb;
    return;
  end if;
  if p_role_id is not null
    and not exists (select 1 from app.roles as role_row where role_row.id = p_role_id) then
    return query select 'role_not_found'::text, null::jsonb;
    return;
  end if;

  window_start := case when p_window_days is null then null
    else p_as_of - p_window_days * interval '24 hours' end;

  with scope_cycles as (
    select
      cycle_row.id as cycle_id,
      cycle_row.role_id,
      cycle_row.cycle_number,
      cycle_row.status,
      case p_split
        when 'judge_prompt' then cycle_row.judgement_prompt_version_id
        when 'policy' then cycle_row.policy_version_id
      end as key_id
    from app.autonomous_sourcing_cycles as cycle_row
    where (p_role_id is null or cycle_row.role_id = p_role_id)
      and cycle_row.created_at <= p_as_of
      and (window_start is null or cycle_row.created_at > window_start)
  ),
  metric_rows as materialized (
    select
      shown_row.*,
      case p_split
        when 'judge_prompt' then shown_row.judge_prompt_version_id
        when 'policy' then shown_row.policy_version_id
      end as key_id
    from private.autonomous_sourcing_review_metric_rows(p_role_id, p_as_of, window_start)
      as shown_row
  ),
  split_groups as (
    select null::uuid as key_id, null::integer as version_number
    where p_split = 'none'
    union all
    select picked.key_id,
      case p_split
        when 'judge_prompt' then prompt_row.version_number
        else policy_row.version_number
      end
    from (
      select distinct scope_row.key_id
      from scope_cycles as scope_row
      where p_split <> 'none' and scope_row.key_id is not null
    ) as picked
    left join app.ai_prompt_versions as prompt_row
      on p_split = 'judge_prompt' and prompt_row.id = picked.key_id
    left join app.autonomous_sourcing_policy_versions as policy_row
      on p_split = 'policy' and policy_row.id = picked.key_id
  ),
  -- Counts of the queue, the sample, each verdict, each company group and each signal bucket, by group.
  dimension_counts as (
    select shown_row.key_id, 'queue'::text as dimension, ''::text as bucket,
      pg_catalog.count(*)::integer as shown_count,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer
        as decided_count,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
        as approved_count
    from metric_rows as shown_row
    where shown_row.population = 'queue'
    group by shown_row.key_id
    union all
    select shown_row.key_id, 'sample', '',
      pg_catalog.count(*)::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
    from metric_rows as shown_row
    where shown_row.population = 'sample'
    group by shown_row.key_id
    union all
    select shown_row.key_id, 'verdict', shown_row.verdict,
      pg_catalog.count(*)::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
    from metric_rows as shown_row
    where shown_row.population = 'queue'
    group by shown_row.key_id, shown_row.verdict
    union all
    select shown_row.key_id, 'group', shown_row.source_group,
      pg_catalog.count(*)::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
    from metric_rows as shown_row
    where shown_row.population = 'queue'
    group by shown_row.key_id, shown_row.source_group
    union all
    -- A search with several kinds counts in each, so these rows overlap. Null is untracked, unscored or
    -- stale, an empty array is scored with nothing live.
    select shown_row.key_id, 'signal', bucket_row.bucket_name,
      pg_catalog.count(*)::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer,
      (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
    from metric_rows as shown_row
    cross join lateral (
      select distinct pg_catalog.unnest(case
        when shown_row.signal_kinds is null then array['untracked']::text[]
        when pg_catalog.cardinality(shown_row.signal_kinds) = 0 then array['none']::text[]
        else shown_row.signal_kinds end) as bucket_name
    ) as bucket_row
    where shown_row.population = 'queue'
    group by shown_row.key_id, bucket_row.bucket_name
  ),
  -- The rows every group always has, in the order the page shows them.
  fixed_buckets as (
    select 'verdict'::text as dimension, listed.bucket, listed.ordinal
    from pg_catalog.unnest(pg_catalog.string_to_array($verdicts$strong,maybe$verdicts$, ','))
      with ordinality as listed(bucket, ordinal)
    union all
    select 'group', listed.bucket, listed.ordinal
    from pg_catalog.unnest(pg_catalog.string_to_array(
      $groups$mentioned,member,recommended,market$groups$, ','))
      with ordinality as listed(bucket, ordinal)
    union all
    select 'signal', listed.bucket, listed.ordinal
    from pg_catalog.unnest(pg_catalog.string_to_array(
      $signals$layoffs,stalled_funding,headcount_shrinking,hiring_freeze,down_round,leadership_exits,acquired,rto_mandate,vesting_cohort,strategy_change,none,untracked$signals$,
      ',')) with ordinality as listed(bucket, ordinal)
  ),
  filled_buckets as (
    select split_group.key_id, fixed.dimension, fixed.bucket, fixed.ordinal,
      coalesce(counted.shown_count, 0) as shown_count,
      coalesce(counted.decided_count, 0) as decided_count,
      coalesce(counted.approved_count, 0) as approved_count
    from split_groups as split_group
    cross join fixed_buckets as fixed
    left join dimension_counts as counted
      on counted.key_id is not distinct from split_group.key_id
      and counted.dimension = fixed.dimension
      and counted.bucket = fixed.bucket
  ),
  -- Per Role: one row for each cycle of the group, newest first. Across Roles: one row for each cycle
  -- number, oldest first, with the number of Roles that have such a cycle.
  cycle_figures as (
    select scope_row.key_id,
      case when p_role_id is not null then scope_row.cycle_id end as cycle_id,
      scope_row.cycle_number,
      case when p_role_id is not null then scope_row.status end as status,
      pg_catalog.count(distinct scope_row.role_id)::integer as role_count,
      coalesce(pg_catalog.sum(counted.shown_count), 0)::integer as shown_count,
      coalesce(pg_catalog.sum(counted.decided_count), 0)::integer as decided_count,
      coalesce(pg_catalog.sum(counted.approved_count), 0)::integer as approved_count
    from scope_cycles as scope_row
    left join (
      select shown_row.cycle_id,
        pg_catalog.count(*)::integer as shown_count,
        (pg_catalog.count(*) filter (where shown_row.current_decision is not null))::integer
          as decided_count,
        (pg_catalog.count(*) filter (where shown_row.current_decision = 'approved'))::integer
          as approved_count
      from metric_rows as shown_row
      where shown_row.population = 'queue'
      group by shown_row.cycle_id
    ) as counted on counted.cycle_id = scope_row.cycle_id
    where p_split = 'none' or scope_row.key_id is not null
    group by scope_row.key_id,
      case when p_role_id is not null then scope_row.cycle_id end,
      scope_row.cycle_number,
      case when p_role_id is not null then scope_row.status end
  ),
  cycle_listed as (
    select figure.*,
      pg_catalog.row_number() over (
        partition by figure.key_id
        order by case when p_role_id is not null
          then -figure.cycle_number else figure.cycle_number end,
          figure.cycle_id) as list_position,
      pg_catalog.count(*) over (partition by figure.key_id) as listed_total
    from cycle_figures as figure
  ),
  time_figures as (
    select shown_row.key_id,
      (pg_catalog.count(*) filter (
        where shown_row.has_original and shown_row.original_dwell_ms is not null))::integer
        as time_count,
      (pg_catalog.count(*) filter (
        where shown_row.has_original and shown_row.original_dwell_ms is null))::integer
        as missing_count,
      (pg_catalog.count(*) filter (
        where shown_row.original_dwell_ms = 3600000))::integer as clamped_count,
      pg_catalog.percentile_disc(0.5) within group (order by shown_row.original_dwell_ms)
        as median_ms,
      pg_catalog.percentile_disc(0.9) within group (order by shown_row.original_dwell_ms)
        as p90_ms
    from metric_rows as shown_row
    where shown_row.population = 'queue'
    group by shown_row.key_id
  ),
  group_documents as (
    select
      split_group.key_id,
      split_group.version_number,
      pg_catalog.jsonb_build_object(
        'key', pg_catalog.jsonb_build_object(
          'judgePromptVersionId', case when p_split = 'judge_prompt' then split_group.key_id end,
          'judgePromptVersionNumber',
            case when p_split = 'judge_prompt' then split_group.version_number end,
          'policyVersionId', case when p_split = 'policy' then split_group.key_id end,
          'policyVersionNumber',
            case when p_split = 'policy' then split_group.version_number end),
        'queue', pg_catalog.jsonb_build_object(
          'shown', coalesce(queue_row.shown_count, 0),
          'decided', coalesce(queue_row.decided_count, 0),
          'approved', coalesce(queue_row.approved_count, 0)),
        'rejectSample', pg_catalog.jsonb_build_object(
          'shown', coalesce(sample_row.shown_count, 0),
          'decided', coalesce(sample_row.decided_count, 0),
          'approved', coalesce(sample_row.approved_count, 0)),
        'byCycle', coalesce((
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'cycleId', listed.cycle_id,
              'cycleNumber', listed.cycle_number,
              'status', listed.status,
              'roleCount', listed.role_count,
              'shown', listed.shown_count,
              'decided', listed.decided_count,
              'approved', listed.approved_count)
            order by listed.list_position)
          from cycle_listed as listed
          where listed.key_id is not distinct from split_group.key_id
            and listed.list_position <= 100), '[]'::jsonb),
        'byCycleTruncated', coalesce((
          select pg_catalog.max(listed.listed_total) > 100
          from cycle_listed as listed
          where listed.key_id is not distinct from split_group.key_id), false),
        'byVerdict', (
          select pg_catalog.jsonb_object_agg(
            filled.bucket,
            pg_catalog.jsonb_build_object(
              'shown', filled.shown_count,
              'decided', filled.decided_count,
              'approved', filled.approved_count))
          from filled_buckets as filled
          where filled.key_id is not distinct from split_group.key_id
            and filled.dimension = 'verdict'),
        'byGroup', (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'group', filled.bucket,
              'shown', filled.shown_count,
              'decided', filled.decided_count,
              'approved', filled.approved_count)
            order by filled.ordinal)
          from filled_buckets as filled
          where filled.key_id is not distinct from split_group.key_id
            and filled.dimension = 'group'),
        'bySignal', (
          select pg_catalog.jsonb_agg(
            pg_catalog.jsonb_build_object(
              'bucket', filled.bucket,
              'shown', filled.shown_count,
              'decided', filled.decided_count,
              'approved', filled.approved_count)
            order by filled.ordinal)
          from filled_buckets as filled
          where filled.key_id is not distinct from split_group.key_id
            and filled.dimension = 'signal'),
        'decisionTime', pg_catalog.jsonb_build_object(
          'count', coalesce(time_row.time_count, 0),
          'missingCount', coalesce(time_row.missing_count, 0),
          'clampedCount', coalesce(time_row.clamped_count, 0),
          'medianMs', time_row.median_ms,
          'p90Ms', time_row.p90_ms)) as document
    from split_groups as split_group
    left join dimension_counts as queue_row
      on queue_row.key_id is not distinct from split_group.key_id
      and queue_row.dimension = 'queue'
    left join dimension_counts as sample_row
      on sample_row.key_id is not distinct from split_group.key_id
      and sample_row.dimension = 'sample'
    left join time_figures as time_row
      on time_row.key_id is not distinct from split_group.key_id
  ),
  -- Across Roles only: every Role with a cycle in scope, its queue and its sample, most decided first.
  role_figures as (
    select
      role_row.role_id,
      (pg_catalog.count(shown_row.role_id) filter (where shown_row.population = 'queue'))::integer
        as queue_shown,
      (pg_catalog.count(shown_row.role_id) filter (
        where shown_row.population = 'queue' and shown_row.current_decision is not null))::integer
        as queue_decided,
      (pg_catalog.count(shown_row.role_id) filter (
        where shown_row.population = 'queue' and shown_row.current_decision = 'approved'))::integer
        as queue_approved,
      (pg_catalog.count(shown_row.role_id) filter (where shown_row.population = 'sample'))::integer
        as sample_shown,
      (pg_catalog.count(shown_row.role_id) filter (
        where shown_row.population = 'sample' and shown_row.current_decision is not null))::integer
        as sample_decided,
      (pg_catalog.count(shown_row.role_id) filter (
        where shown_row.population = 'sample' and shown_row.current_decision = 'approved'))::integer
        as sample_approved
    from (select distinct scope_row.role_id from scope_cycles as scope_row) as role_row
    left join metric_rows as shown_row on shown_row.role_id = role_row.role_id
    where p_role_id is null
    group by role_row.role_id
  ),
  role_listed as (
    select figure.*,
      pg_catalog.row_number() over (
        order by figure.queue_decided desc, figure.role_id) as list_position
    from role_figures as figure
  )
  select pg_catalog.jsonb_build_object(
    'scope', pg_catalog.jsonb_build_object(
      'roleId', p_role_id,
      'asOf', p_as_of,
      'windowStartsAt', window_start,
      'split', p_split,
      'rolesIncluded', (select pg_catalog.count(distinct scope_row.role_id)::integer
        from scope_cycles as scope_row),
      'cyclesIncluded', (select pg_catalog.count(*)::integer from scope_cycles)),
    'groups', coalesce((
      select pg_catalog.jsonb_agg(
        document_row.document
        order by document_row.version_number desc nulls last, document_row.key_id)
      from group_documents as document_row), '[]'::jsonb),
    'perRole', case when p_role_id is null then coalesce((
      select pg_catalog.jsonb_agg(
        pg_catalog.jsonb_build_object(
          'roleId', listed.role_id,
          'queue', pg_catalog.jsonb_build_object(
            'shown', listed.queue_shown,
            'decided', listed.queue_decided,
            'approved', listed.queue_approved),
          'rejectSample', pg_catalog.jsonb_build_object(
            'shown', listed.sample_shown,
            'decided', listed.sample_decided,
            'approved', listed.sample_approved))
        order by listed.list_position)
      from role_listed as listed
      where listed.list_position <= 500), '[]'::jsonb) end,
    'perRoleTruncated', case when p_role_id is null
      then (select pg_catalog.count(*) from role_listed) > 500 end)
  into built_json;

  return query select 'loaded'::text, built_json;
end
$function$;

comment on function private.autonomous_sourcing_review_metric_rows(uuid, timestamp with time zone, timestamp with time zone) is
  'PRO-660. One row for each result a Member was shown, or could be shown, in a scope: its latest judged judgement made at or before the as-of time puts it in the queue (strong or maybe) or, for a result drawn into the reject sample by a cycle that drew it by then, in the sample (no). The cycle must be in scope: made at or before the as-of time and after the window start, for one Role or every Role. Each row carries the cycle, the judge prompt and settings versions the cycle pinned, the verdict, the target company''s source group, the search''s market signal kinds, the current decision as of the as-of time (a decision no decision made by then supersedes), whether an original decision exists and its dwell time. No note, quick pick, reason, name, person, snapshot, result, decision or judgement id. A helper; granted to no runtime role.';
comment on function private.load_autonomous_sourcing_review_metrics(uuid, uuid, uuid, timestamp with time zone, integer, text) is
  'PRO-660. Web only. Active-Member read of how well the review queue works, for one Role or every Role, as of a time and over a window of 30, 90 or 365 days or all (null), split by none, the judge prompt version or the settings version: for each group the queue''s and the reject sample''s shown, decided and approved counts, the queue by cycle (one Role: each cycle newest first; every Role: each cycle number oldest first with its Role count, at most 100), by verdict, by company group (four rows) and by market signal bucket (twelve rows that overlap), and the median and slowest tenth of the original decisions'' dwell times. Across Roles it also lists each Role''s counts, most decided first (at most 500). Counts, version ids and numbers, and millisecond amounts only: no person, result, decision, name, note or reason. Takes no lock, reads one snapshot and writes nothing. Outcomes: loaded, actor_forbidden, invalid_request, role_not_found.';

revoke all privileges on function
  private.autonomous_sourcing_review_metric_rows(uuid, timestamp with time zone, timestamp with time zone),
  private.load_autonomous_sourcing_review_metrics(uuid, uuid, uuid, timestamp with time zone, integer, text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function
  private.load_autonomous_sourcing_review_metrics(uuid, uuid, uuid, timestamp with time zone, integer, text)
to provena_web;

-- ---------------------------------------------------------------------------
-- 3. Post-check
-- ---------------------------------------------------------------------------

do $check$
declare
  door constant text :=
    'private.load_autonomous_sourcing_review_metrics(uuid,uuid,uuid,timestamp with time zone,integer,text)';
  helper constant text :=
    'private.autonomous_sourcing_review_metric_rows(uuid,timestamp with time zone,timestamp with time zone)';
begin
  if not pg_catalog.has_function_privilege('provena_web', door, 'EXECUTE') then
    raise exception 'The web runtime cannot call the review metrics door.';
  end if;
  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, door, 'EXECUTE')
  ) then
    raise exception 'The review metrics door is callable by a role other than the web runtime.';
  end if;
  if exists (
    select 1
    from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
      ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
      ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
  ) then
    raise exception 'The review metrics helper is callable by a runtime role.';
  end if;
  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc_row
    join pg_catalog.pg_namespace as namespace_row on namespace_row.oid = proc_row.pronamespace
    where namespace_row.nspname = 'private'
      and proc_row.proname in (
        'autonomous_sourcing_review_metric_rows', 'load_autonomous_sourcing_review_metrics')
      and proc_row.prosecdef
      and proc_row.provolatile = 's'
      and proc_row.proconfig = array['search_path=""']) <> 2 then
    raise exception 'A review metrics function is not a stable security definer with an empty search path.';
  end if;
end
$check$;

-- Additive for a deployed build: one helper and one web door that nothing deployed calls, and no table,
-- column, constraint or existing function is touched. Only the new web build calls the door, so the web
-- minimum moves to this revision; the worker minimum and the ledger floor stay.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261124163534', '20261117030958', null);

reset search_path;
reset role;

commit;
