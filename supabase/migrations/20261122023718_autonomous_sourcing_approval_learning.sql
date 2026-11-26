begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- PRO-648. What the Members' decisions say about a target company changes what the
-- engine does with it. The current, non-sample decisions on the results a company's
-- searches found are its approval: the order ranks the companies of a source group
-- by a smoothed approval score, the persona plan drops a company the Members keep
-- turning away, and a company whose persona's rejects agree on a quick pick gets a
-- new persona instead of the old one. A pin puts a dropped company back at once,
-- and a pinned company is never dropped.
--
-- The reject sample is left out on both sides: it measures the judge, not the
-- company. A reviewer's note never reaches an agent; the doors below hand over
-- quick-pick codes and counts. The persona and target company agents read the new
-- feedback only when the active prompt is version 2 or later, so this migration
-- changes what no agent is told until a later reviewed change activates one.
--
-- The agents' begin doors and the Companies list are new doors that wrap the
-- first ones, the way begin_autonomous_sourcing_judgement_batch_v2 does: the first
-- doors keep their signature and keys, so a deployed build calls them unchanged,
-- and they never return the new status reason.

do $check$
declare
  table_name text;
begin
  foreach table_name in array array[
    'autonomous_sourcing_policy_versions',
    'autonomous_sourcing_target_companies',
    'autonomous_sourcing_cycle_personas',
    'autonomous_sourcing_persona_versions',
    'autonomous_sourcing_review_decisions',
    'autonomous_sourcing_results',
    'autonomous_sourcing_searches',
    'autonomous_sourcing_cycles',
    'autonomous_sourcing_learning_lines',
    'ai_prompt_versions',
    'ai_runs',
    'audit_events'
  ] loop
    if pg_catalog.to_regclass('app.' || table_name) is null then
      raise exception 'A table the autonomous sourcing approval learning relies on is missing: %',
        table_name;
    end if;
  end loop;
  if pg_catalog.to_regprocedure('private.autonomous_sourcing_target_order(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_target_is_excluded(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.claim_autonomous_sourcing_persona_stage(uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_persona(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_list_research(uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_role(uuid,uuid,uuid)') is null
    or pg_catalog.to_regprocedure(
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)')
      is null
    or pg_catalog.to_regprocedure('private.current_autonomous_sourcing_policy()') is null
    or pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_current_learnings_version(uuid)') is null then
    raise exception 'A function the autonomous sourcing approval learning relies on is missing.';
  end if;
  if pg_catalog.to_regprocedure(
      'private.autonomous_sourcing_company_approval_stats(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.apply_autonomous_sourcing_company_approval(uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)') is not null
    or pg_catalog.to_regprocedure(
      'private.begin_autonomous_sourcing_target_list_research_v2(uuid,uuid)') is not null
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_policy_versions'::pg_catalog.regclass
        and attribute_row.attname in (
          'company_drop_min_decisions', 'company_drop_max_approval_percent',
          'persona_rewrite_min_rejects', 'persona_rewrite_share_percent')
        and not attribute_row.attisdropped)
    or exists (
      select 1 from pg_catalog.pg_attribute as attribute_row
      where attribute_row.attrelid = 'app.autonomous_sourcing_cycle_personas'::pg_catalog.regclass
        and attribute_row.attname = 'rewrite_reason_codes'
        and not attribute_row.attisdropped) then
    raise exception 'The autonomous sourcing approval learning already exists.';
  end if;
  if exists (
    select 1 from app.autonomous_sourcing_target_companies as target_row
    where target_row.status_reason = 'low_approval') then
    raise exception 'A target company already has the low_approval reason.';
  end if;
end
$check$;

-- ---------------------------------------------------------------------------
-- 1. The thresholds, in the policy row
-- ---------------------------------------------------------------------------

-- The policy version is immutable, and adding a column with a default fires no
-- row trigger, so version 1 reads 10, 10, 3 and 50 without an update and every
-- insert that lists its own columns keeps working.
alter table app.autonomous_sourcing_policy_versions
  add column company_drop_min_decisions smallint not null default 10,
  add column company_drop_max_approval_percent smallint not null default 10,
  add column persona_rewrite_min_rejects smallint not null default 3,
  add column persona_rewrite_share_percent smallint not null default 50,
  add constraint autonomous_sourcing_policy_versions_approval_rules_check check (
    company_drop_min_decisions between 1 and 1000
    and company_drop_max_approval_percent between 0 and 100
    and persona_rewrite_min_rejects between 1 and 1000
    and persona_rewrite_share_percent between 1 and 100);

comment on column app.autonomous_sourcing_policy_versions.company_drop_min_decisions is
  'The fewest current, non-sample decisions on a company''s results before the persona plan can drop it for low approval, from 1 to 1000.';
comment on column app.autonomous_sourcing_policy_versions.company_drop_max_approval_percent is
  'A company is dropped when fewer than this share, in whole percent, of its current non-sample decisions are approvals, from 0 to 100. 0 never drops a company, and the bar is strict: 1 approval in 10 decisions is exactly 10 percent and is kept.';
comment on column app.autonomous_sourcing_policy_versions.persona_rewrite_min_rejects is
  'The fewest current non-sample rejects of the results found with a company''s newest persona before a quick pick can make a cluster that asks for a new persona, from 1 to 1000.';
comment on column app.autonomous_sourcing_policy_versions.persona_rewrite_share_percent is
  'A quick pick makes a cluster when at least this share, in whole percent, of those rejects carry it, from 1 to 100.';

-- ---------------------------------------------------------------------------
-- 2. A company dropped for low approval, and a persona written for a cluster
-- ---------------------------------------------------------------------------

alter table app.autonomous_sourcing_target_companies
  drop constraint autonomous_sourcing_target_companies_status_reason_check,
  add constraint autonomous_sourcing_target_companies_status_reason_check check (
    status_reason is null or status_reason in (
      'no_match', 'lookup_failed', 'lookup_ambiguous', 'lookup_interrupted',
      'query_refused', 'duplicate_company', 'low_approval'));

comment on column app.autonomous_sourcing_target_companies.status_reason is
  'PRO-639, PRO-648. Why a company is not_found or dropped: no_match, lookup_failed, lookup_ambiguous, lookup_interrupted, query_refused, duplicate_company, or low_approval for a queued company the persona plan dropped because the Members approved too few of its results. A pin or a recovered approval rate puts a low_approval company back to queued. Null otherwise.';
comment on column app.autonomous_sourcing_target_companies.approved_count is
  'PRO-631. Unused: no door writes it. A company''s approval is computed from the current non-sample decisions by private.autonomous_sourcing_company_approval_stats, so there is no counter to keep in step with a changed mind.';
comment on column app.autonomous_sourcing_target_companies.rejected_count is
  'PRO-631. Unused: no door writes it. See approved_count.';

alter table app.autonomous_sourcing_cycle_personas
  add column rewrite_reason_codes text[],
  add constraint autonomous_sourcing_cycle_personas_rewrite_check check (
    rewrite_reason_codes is null
    or (pg_catalog.cardinality(rewrite_reason_codes) > 0
      and rewrite_reason_codes <@ array[
        'wrong_level', 'wrong_background', 'job_hopper', 'location']::text[]
      and not persona_reused));

comment on column app.autonomous_sourcing_cycle_personas.rewrite_reason_codes is
  'PRO-648. The quick picks that made the plan write a new persona instead of reusing the newest one: at least the policy minimum of current non-sample rejects of its results, and at least the policy share of them carrying the pick. Null when the plan found no cluster, and never set on a reused persona. Codes only, no note and no person.';

-- ---------------------------------------------------------------------------
-- 3. Helpers, granted to no runtime
-- ---------------------------------------------------------------------------

-- The decisions of each company of a Role, counted over current decisions: one a
-- later decision supersedes is not counted, and neither is one on a result of the
-- reject sample, which measures the judge. A result belongs to the company whose
-- search found the person first. The partial unique index on the superseded
-- decision serves the exists.
create function private.autonomous_sourcing_company_approval_stats(p_role_id uuid)
returns table (target_company_id uuid, decided_count integer, approved_count integer)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    result_row.target_company_id,
    pg_catalog.count(*)::integer,
    (pg_catalog.count(*) filter (where decision_row.decision = 'approved'))::integer
  from app.autonomous_sourcing_review_decisions as decision_row
  join app.autonomous_sourcing_results as result_row
    on result_row.id = decision_row.result_id
    and result_row.role_id = decision_row.role_id
  where decision_row.role_id = p_role_id
    and not decision_row.reject_sample
    and not exists (
      select 1
      from app.autonomous_sourcing_review_decisions as later_row
      where later_row.supersedes_decision_id = decision_row.id)
  group by result_row.target_company_id;
$function$;

-- The drop rule in integers, so SQL and the domain function cannot round
-- differently. The pin exemption is the caller's, because it reads the row.
create function private.autonomous_sourcing_company_low_approval(
  p_decided integer,
  p_approved integer,
  p_min integer,
  p_percent integer
)
returns boolean
language sql
immutable
set search_path = ''
as $function$
  select coalesce(
    p_decided >= p_min and p_approved::bigint * 100 < p_percent::bigint * p_decided,
    false);
$function$;

-- The quick picks that repeat among the current non-sample rejects of the results
-- found with one persona version. Every such reject is in the total, with or
-- without a pick. A code clusters when the total reaches the minimum and at least
-- the share of the rejects carry it; only the four picks a persona can act on are
-- candidates, in the order a tie is broken. Most frequent first.
create function private.autonomous_sourcing_persona_reject_clusters(
  p_role_id uuid,
  p_persona_version_id uuid,
  p_min integer,
  p_share integer
)
returns table (reason_code text, code_position integer, reject_count integer, total_rejects integer)
language sql
stable
security definer
set search_path = ''
as $function$
  with rejects as (
    select decision_row.quick_picks as picks
    from app.autonomous_sourcing_review_decisions as decision_row
    join app.autonomous_sourcing_results as result_row
      on result_row.id = decision_row.result_id
      and result_row.role_id = decision_row.role_id
    join app.autonomous_sourcing_searches as search_row
      on search_row.id = result_row.search_id
      and search_row.role_id = result_row.role_id
    where decision_row.role_id = p_role_id
      and decision_row.decision = 'rejected'
      and not decision_row.reject_sample
      and search_row.persona_version_id = p_persona_version_id
      and not exists (
        select 1
        from app.autonomous_sourcing_review_decisions as later_row
        where later_row.supersedes_decision_id = decision_row.id)
  ),
  total as (
    select pg_catalog.count(*)::integer as rejected_count from rejects
  ),
  counted as (
    select code.reason_code, code.code_position::integer as code_position,
      (select pg_catalog.count(*) from rejects
        where code.reason_code = any (rejects.picks))::integer as reject_count
    from pg_catalog.unnest(
      array['wrong_level', 'wrong_background', 'job_hopper', 'location']::text[])
      with ordinality as code(reason_code, code_position)
  )
  select counted.reason_code, counted.code_position, counted.reject_count,
    total.rejected_count
  from counted
  cross join total
  where total.rejected_count >= p_min
    and counted.reject_count > 0
    and counted.reject_count::bigint * 100 >= p_share::bigint * total.rejected_count
  order by counted.reject_count desc, counted.code_position;
$function$;

-- Whether the capability's active prompt is version 2 or later, the first that is
-- written to read feedback. A capability with no active prompt reads none.
create function private.autonomous_sourcing_prompt_reads_feedback(p_capability text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select prompt_row.version_number >= 2
    from app.ai_prompt_versions as prompt_row
    where prompt_row.capability = p_capability
      and prompt_row.activated_at is not null
      and prompt_row.retired_at is null), false);
$function$;

-- Drops the queued, unpinned companies the Members keep rejecting and puts back
-- the dropped ones a pin or a recovered rate no longer leaves below the bar. The
-- caller is the persona plan: it holds the cycle's lock, which every pin, removal
-- and restore of the Role takes first, so a pin made first exempts the company
-- and a pin made after finds it dropped and puts it back. The rule reads the
-- cycle's own policy version. Requeue runs first, so a company is never put back
-- and dropped in one call. Returns how many companies were dropped.
create function private.apply_autonomous_sourcing_company_approval(p_cycle_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $function$
declare
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  changed record;
  changed_time timestamptz := pg_catalog.transaction_timestamp();
  dropped_count integer := 0;
begin
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  if cycle_record.id is null then
    return 0;
  end if;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;

  for changed in
    select target_row.id as target_id,
      coalesce(stats.decided_count, 0) as decided_count,
      coalesce(stats.approved_count, 0) as approved_count
    from app.autonomous_sourcing_target_companies as target_row
    left join private.autonomous_sourcing_company_approval_stats(cycle_record.role_id) as stats
      on stats.target_company_id = target_row.id
    where target_row.role_id = cycle_record.role_id
      and target_row.status = 'dropped'
      and target_row.status_reason = 'low_approval'
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(
        cycle_record.role_id, target_row.id)
      and (target_row.pinned
        or not private.autonomous_sourcing_company_low_approval(
          coalesce(stats.decided_count, 0), coalesce(stats.approved_count, 0),
          policy_record.company_drop_min_decisions,
          policy_record.company_drop_max_approval_percent))
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'queued',
      status_reason = null,
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.target_requeued', 'autonomous_sourcing_target_company',
      changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', cycle_record.role_id,
        'cycleId', cycle_record.id,
        'targetCompanyId', changed.target_id,
        'reason', 'low_approval',
        'decidedCount', changed.decided_count,
        'approvedCount', changed.approved_count,
        'policyVersionId', policy_record.id),
      changed_time);
  end loop;

  for changed in
    select target_row.id as target_id, stats.decided_count, stats.approved_count
    from app.autonomous_sourcing_target_companies as target_row
    join private.autonomous_sourcing_company_approval_stats(cycle_record.role_id) as stats
      on stats.target_company_id = target_row.id
    where target_row.role_id = cycle_record.role_id
      and target_row.status = 'queued'
      and not target_row.excluded
      and not target_row.pinned
      and not private.autonomous_sourcing_target_is_excluded(
        cycle_record.role_id, target_row.id)
      and private.autonomous_sourcing_company_low_approval(
        stats.decided_count, stats.approved_count,
        policy_record.company_drop_min_decisions,
        policy_record.company_drop_max_approval_percent)
    order by target_row.id
    for update of target_row
  loop
    update app.autonomous_sourcing_target_companies as target_row set
      status = 'dropped',
      status_reason = 'low_approval',
      lock_version = target_row.lock_version + 1,
      updated_at = changed_time
    where target_row.id = changed.target_id;
    insert into app.audit_events (
      action, resource_type, resource_id, actor_kind, after_json, occurred_at
    ) values (
      'autonomous_sourcing.target_dropped', 'autonomous_sourcing_target_company',
      changed.target_id, 'system'::app.actor_kind,
      pg_catalog.jsonb_build_object(
        'roleId', cycle_record.role_id,
        'cycleId', cycle_record.id,
        'targetCompanyId', changed.target_id,
        'reason', 'low_approval',
        'decidedCount', changed.decided_count,
        'approvedCount', changed.approved_count,
        'policyVersionId', policy_record.id),
      changed_time);
    dropped_count := dropped_count + 1;
  end loop;
  return dropped_count;
end
$function$;

-- ---------------------------------------------------------------------------
-- 4. The order: a smoothed approval score inside the source group
-- ---------------------------------------------------------------------------

-- Same signature and result shape as before. After the group, the companies of a
-- group sort by (approved + 1) / (decided + 2), best first, so a company nobody
-- has decided on sits between a well-received one and a poor one and a single
-- rejection does not bury it. With no decisions every score is one half and the
-- order is what it was. The planner filters this order and the screen shows all of
-- it, so there is no second ordering.
create or replace function private.autonomous_sourcing_target_order(p_role_id uuid)
returns table (target_company_id uuid, list_position bigint)
language sql
stable
security definer
set search_path = ''
as $function$
  select
    ranked.target_id,
    pg_catalog.row_number() over (
      order by (ranked.excluded or ranked.ruled), ranked.pinned_at nulls last,
        ranked.group_rank nulls last,
        ((ranked.approved_count + 1)::numeric / (ranked.decided_count + 2)) desc,
        ranked.source_ordinal nulls last, ranked.target_id)
  from (
    select
      target_row.id as target_id,
      target_row.excluded as excluded,
      (ruled.exclusion_id is not null) as ruled,
      target_row.pinned_at as pinned_at,
      best.group_rank as group_rank,
      best.source_ordinal as source_ordinal,
      coalesce(stats.decided_count, 0) as decided_count,
      coalesce(stats.approved_count, 0) as approved_count
    from app.autonomous_sourcing_target_companies as target_row
    left join lateral (
      select
        private.autonomous_sourcing_target_group_rank(source_row.source_group) as group_rank,
        source_row.ordinal as source_ordinal
      from app.autonomous_sourcing_target_company_sources as source_row
      where source_row.target_company_id = target_row.id
      order by group_rank, source_ordinal
      limit 1
    ) as best on true
    left join private.autonomous_sourcing_target_exclusions(p_role_id) as ruled
      on ruled.target_company_id = target_row.id
    left join private.autonomous_sourcing_company_approval_stats(p_role_id) as stats
      on stats.target_company_id = target_row.id
    where target_row.role_id = p_role_id
  ) as ranked;
$function$;

comment on function private.autonomous_sourcing_target_order(uuid) is
  'PRO-639, PRO-640, PRO-641, PRO-648. The one order of a Role''s target companies: pinned ones first by when they were pinned, then by best group, then by smoothed approval (approved plus 1 over decided plus 2, best first, current non-sample decisions only), then position in the group and id, with removed companies and companies an exclusion covers last. Helper, granted to no runtime.';

-- ---------------------------------------------------------------------------
-- 5. Where the rules are enforced
-- ---------------------------------------------------------------------------

-- Each marker is the latest body's own text and must appear exactly once; a
-- replaced body that differs refuses the migration instead of silently skipping
-- an enforcement point. The signatures, result shapes and outcome sets stay as
-- they were, so a deployed worker or web build reads them the same way.
do $patch$
declare
  patches text[][] := array[
    -- The plan drops and puts back companies first, then takes the first
    -- companies of the order. A cluster of rejects makes a company's newest
    -- agent persona unusable, so the agent writes a new one.
    array[
      'private.claim_autonomous_sourcing_persona_stage(uuid)',
      $old$    where policy_row.id = cycle_record.policy_version_id;

    -- A company is reused only when its newest persona was written against the
    -- Role Brain version this cycle pinned.
$old$,
      $new$    where policy_row.id = cycle_record.policy_version_id;

    -- A company the Members keep rejecting leaves the queue before the plan, and
    -- one a pin or a recovered approval rate puts back returns to it.
    perform private.apply_autonomous_sourcing_company_approval(cycle_record.id);

    -- A company is reused only when its newest persona was written against the
    -- Role Brain version this cycle pinned and its rejects name no change to make.
$new$
    ],
    array[
      'private.claim_autonomous_sourcing_persona_stage(uuid)',
      $old$      role_id, cycle_id, target_company_id, rank, status, persona_version_id,
      persona_reused, settled_at
    )
    select
      cycle_record.role_id, cycle_record.id, planned.target_id, planned.plan_position,
      case when latest.persona_version_id is not null
        and latest.role_brain_version_id = cycle_record.role_brain_version_id
        then 'ready' else 'pending' end,
      case when latest.role_brain_version_id = cycle_record.role_brain_version_id
        then latest.persona_version_id else null end,
      coalesce(latest.role_brain_version_id = cycle_record.role_brain_version_id, false),
      case when latest.role_brain_version_id = cycle_record.role_brain_version_id
        then planned_time else null end
    from ($old$,
      $new$      role_id, cycle_id, target_company_id, rank, status, persona_version_id,
      persona_reused, settled_at, rewrite_reason_codes
    )
    select
      cycle_record.role_id, cycle_record.id, planned.target_id, planned.plan_position,
      case when latest.persona_version_id is not null
        and latest.role_brain_version_id = cycle_record.role_brain_version_id
        and clustered.codes is null
        then 'ready' else 'pending' end,
      case when latest.role_brain_version_id = cycle_record.role_brain_version_id
        and clustered.codes is null
        then latest.persona_version_id else null end,
      coalesce(latest.role_brain_version_id = cycle_record.role_brain_version_id
        and clustered.codes is null, false),
      case when latest.role_brain_version_id = cycle_record.role_brain_version_id
        and clustered.codes is null
        then planned_time else null end,
      clustered.codes
    from ($new$
    ],
    array[
      'private.claim_autonomous_sourcing_persona_stage(uuid)',
      $old$      select version_row.id as persona_version_id,
        version_row.role_brain_version_id as role_brain_version_id
      from app.autonomous_sourcing_persona_versions as version_row
      where version_row.target_company_id = planned.target_id
      order by version_row.version_number desc
      limit 1
    ) as latest on true;$old$,
      $new$      select version_row.id as persona_version_id,
        version_row.role_brain_version_id as role_brain_version_id,
        version_row.origin as origin
      from app.autonomous_sourcing_persona_versions as version_row
      where version_row.target_company_id = planned.target_id
      order by version_row.version_number desc
      limit 1
    ) as latest on true
    -- Only the agent's own persona is rewritten: a Member's version wins. And only
    -- while the active prompt reads feedback, so the rewrite never runs on a
    -- prompt that was not written for it.
    left join lateral (
      select pg_catalog.array_agg(cluster_row.reason_code
        order by cluster_row.code_position) as codes
      from private.autonomous_sourcing_persona_reject_clusters(
        cycle_record.role_id, latest.persona_version_id,
        policy_record.persona_rewrite_min_rejects::integer,
        policy_record.persona_rewrite_share_percent::integer) as cluster_row
      where latest.origin = 'agent'
        and private.autonomous_sourcing_prompt_reads_feedback(
          'autonomous_sourcing_persona')
    ) as clustered on true;$new$
    ],
    -- The first Companies and Role doors never return the new reason: a deployed
    -- build's decoder knows the six earlier ones.
    array[
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)',
      $old$'statusReason', scoped.status_reason,$old$,
      $new$'statusReason', nullif(scoped.status_reason, 'low_approval'),$new$
    ],
    array[
      'private.load_autonomous_sourcing_role(uuid,uuid,uuid)',
      $old$'statusReason', listed.status_reason,$old$,
      $new$'statusReason', nullif(listed.status_reason, 'low_approval'),$new$
    ],
    -- A Member who pins a company the plan dropped for low approval puts it back
    -- in the queue in the same write, so the pin takes effect at once.
    array[
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$  audit_action text;
begin
$old$,
      $new$  audit_action text;
  was_requeued boolean := false;
begin
$new$
    ],
    array[
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$    next_pinned := p_pinned;
    next_removed := false;
    update app.autonomous_sourcing_target_companies as target_row set
      pinned = p_pinned,$old$,
      $new$    next_pinned := p_pinned;
    next_removed := false;
    was_requeued := p_pinned and target_record.status = 'dropped'
      and target_record.status_reason is not distinct from 'low_approval';
    update app.autonomous_sourcing_target_companies as target_row set
      status = case when was_requeued then 'queued' else target_row.status end,
      status_reason = case when was_requeued then null else target_row.status_reason end,
      pinned = p_pinned,$new$
    ],
    array[
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)',
      $old$      'cancelledSearchIds', pg_catalog.to_jsonb(cancelled_ids)),$old$,
      $new$      'cancelledSearchIds', pg_catalog.to_jsonb(cancelled_ids),
      'requeued', was_requeued),$new$
    ]
  ];
  patch_index integer;
  definition text;
  marker text;
  current_signature text;
begin
  for patch_index in 1 .. pg_catalog.array_length(patches, 1) loop
    if current_signature is distinct from patches[patch_index][1] then
      current_signature := patches[patch_index][1];
      select pg_catalog.pg_get_functiondef(
        current_signature::pg_catalog.regprocedure
      ) into strict definition;
    end if;
    marker := patches[patch_index][2];
    if pg_catalog.length(definition) - pg_catalog.length(
      pg_catalog.replace(definition, marker, '')
    ) <> pg_catalog.length(marker) then
      raise exception 'Unexpected % definition at patch %',
        patches[patch_index][1], patch_index;
    end if;
    definition := pg_catalog.replace(definition, marker, patches[patch_index][3]);
    if patch_index = pg_catalog.array_length(patches, 1)
      or patches[patch_index + 1][1] is distinct from current_signature then
      execute definition;
    end if;
  end loop;
end
$patch$;

-- ---------------------------------------------------------------------------
-- 6. New doors that wrap the first ones
-- ---------------------------------------------------------------------------

-- The Companies list with each company's approval and the drop rule. It reads the
-- first door, so the order, the scope, the 200 limit and the outcomes are its
-- own; the first door hides the low_approval reason, and this one returns the
-- stored reason.
create function private.load_autonomous_sourcing_target_list_v2(
  p_actor_member_id uuid,
  p_actor_auth_user_id uuid,
  p_role_id uuid
)
returns table (
  outcome text,
  list_json jsonb,
  companies_json jsonb,
  truncated boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  loaded record;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
begin
  select first_row.* into loaded
  from private.load_autonomous_sourcing_target_list(
    p_actor_member_id, p_actor_auth_user_id, p_role_id) as first_row;
  if loaded.outcome is distinct from 'loaded' then
    return query select loaded.outcome, loaded.list_json, loaded.companies_json,
      loaded.truncated;
    return;
  end if;

  select policy_row.* into policy_record
  from private.current_autonomous_sourcing_policy() as policy_row;

  return query select
    loaded.outcome,
    loaded.list_json || pg_catalog.jsonb_build_object(
      'approvalRule', pg_catalog.jsonb_build_object(
        'minDecisions', policy_record.company_drop_min_decisions,
        'maxApprovalPercent', policy_record.company_drop_max_approval_percent)),
    (select coalesce(pg_catalog.jsonb_agg(
        listed.company || pg_catalog.jsonb_build_object(
          'statusReason', target_row.status_reason,
          'approval', pg_catalog.jsonb_build_object(
            'decidedCount', coalesce(stats.decided_count, 0),
            'approvedCount', coalesce(stats.approved_count, 0)))
        order by listed.ordinal), '[]'::jsonb)
      from pg_catalog.jsonb_array_elements(loaded.companies_json)
        with ordinality as listed(company, ordinal)
      join app.autonomous_sourcing_target_companies as target_row
        on target_row.id = (listed.company ->> 'targetCompanyId')::uuid
        and target_row.role_id = p_role_id
      left join private.autonomous_sourcing_company_approval_stats(p_role_id) as stats
        on stats.target_company_id = target_row.id),
    loaded.truncated;
end
$function$;

-- The persona agent's begin door, plus the feedback the active prompt reads: the
-- company's newest persona, the quick picks that cluster among its rejects, and
-- the lines of the learnings version the cycle pinned. Codes and counts only, never
-- a reviewer's note. An attempt the first door does not admit is returned as it
-- answered, with nulls. While the active prompt is version 1 the feedback is empty,
-- so the call is the one the first door made. When it is admitted and the prompt
-- reads feedback, the AI run's manifest records the learnings version, the previous
-- persona version and the cluster codes.
create function private.begin_autonomous_sourcing_persona_v2(
  p_cycle_id uuid,
  p_claim_token uuid,
  p_cycle_persona_id uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  attempt_number integer,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  input_json jsonb,
  target_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun record;
  cycle_record app.autonomous_sourcing_cycles%rowtype;
  persona_record app.autonomous_sourcing_cycle_personas%rowtype;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  previous_version app.autonomous_sourcing_persona_versions%rowtype;
  reads_feedback boolean;
  previous_value jsonb;
  clusters_value jsonb;
  cluster_codes jsonb;
  learnings_value jsonb;
begin
  select first_row.* into begun
  from private.begin_autonomous_sourcing_persona(
    p_cycle_id, p_claim_token, p_cycle_persona_id) as first_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.ai_run_id, begun.attempt_number,
      begun.prompt_version_id, begun.model, begun.prompt_template,
      begun.output_schema_json, begun.reasoning_effort, begun.input_json,
      begun.target_json;
    return;
  end if;

  select prompt_row.version_number >= 2 into reads_feedback
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = begun.prompt_version_id;
  if not coalesce(reads_feedback, false) then
    return query select begun.outcome, begun.ai_run_id, begun.attempt_number,
      begun.prompt_version_id, begun.model, begun.prompt_template,
      begun.output_schema_json, begun.reasoning_effort,
      begun.input_json || pg_catalog.jsonb_build_object(
        'feedback', pg_catalog.jsonb_build_object(
          'previousPersona', null,
          'rejectClusters', '[]'::jsonb,
          'learnings', '[]'::jsonb)),
      begun.target_json;
    return;
  end if;

  -- The first door holds the cycle, so the pin and the plan cannot move under
  -- this read.
  select cycle_row.* into cycle_record
  from app.autonomous_sourcing_cycles as cycle_row
  where cycle_row.id = p_cycle_id;
  select persona_row.* into persona_record
  from app.autonomous_sourcing_cycle_personas as persona_row
  where persona_row.id = p_cycle_persona_id;
  select policy_row.* into policy_record
  from app.autonomous_sourcing_policy_versions as policy_row
  where policy_row.id = cycle_record.policy_version_id;
  select version_row.* into previous_version
  from app.autonomous_sourcing_persona_versions as version_row
  where version_row.target_company_id = persona_record.target_company_id
  order by version_row.version_number desc
  limit 1;

  previous_value := case when previous_version.id is null then null
    else pg_catalog.jsonb_build_object(
      'employment', previous_version.persona_json -> 'employment',
      'titles', previous_version.persona_json -> 'titles',
      'locations', previous_version.persona_json -> 'locations',
      'experienceYears', previous_version.persona_json -> 'experienceYears',
      'minTenureMonths', previous_version.persona_json -> 'minTenureMonths',
      'education', previous_version.persona_json -> 'education') end;

  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'reason', cluster_row.reason_code,
        'rejects', cluster_row.reject_count,
        'ofRejects', cluster_row.total_rejects)
      order by cluster_row.reject_count desc, cluster_row.code_position),
      '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(cluster_row.reason_code
      order by cluster_row.reject_count desc, cluster_row.code_position),
      '[]'::jsonb)
  into clusters_value, cluster_codes
  from private.autonomous_sourcing_persona_reject_clusters(
    cycle_record.role_id, previous_version.id,
    policy_record.persona_rewrite_min_rejects::integer,
    policy_record.persona_rewrite_share_percent::integer) as cluster_row
  where previous_version.origin = 'agent'
    and persona_record.rewrite_reason_codes is not null
    and cluster_row.reason_code = any (persona_record.rewrite_reason_codes);

  select coalesce(pg_catalog.jsonb_agg(line.display_text order by line.ordinal),
    '[]'::jsonb)
  into learnings_value
  from (
    select line_row.display_text, line_row.ordinal
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = cycle_record.learnings_version_id
      and line_row.role_id = cycle_record.role_id
    order by line_row.ordinal
    limit policy_record.learning_lines_max
  ) as line;

  update app.ai_runs as ai_row set
    input_manifest_json = ai_row.input_manifest_json
      || pg_catalog.jsonb_build_object(
        'learningsVersionId', cycle_record.learnings_version_id,
        'previousPersonaVersionId', previous_version.id,
        'rejectClusterCodes', cluster_codes)
  where ai_row.id = begun.ai_run_id;

  return query select begun.outcome, begun.ai_run_id, begun.attempt_number,
    begun.prompt_version_id, begun.model, begun.prompt_template,
    begun.output_schema_json, begun.reasoning_effort,
    begun.input_json || pg_catalog.jsonb_build_object(
      'feedback', pg_catalog.jsonb_build_object(
        'previousPersona', previous_value,
        'rejectClusters', clusters_value,
        'learnings', learnings_value)),
    begun.target_json;
end
$function$;

-- The target company agent's begin door, plus the feedback the active prompt reads:
-- the companies a Member liked, with how many of their people were approved, and
-- the lines of the Role's current learnings. At most 20 companies, the best
-- received first; a company a Member removed or an exclusion covers is not one. A
-- Role has no cycle here, so the learnings are the version in force, not a pin.
-- While the active prompt is version 1 both are empty. When the attempt is
-- admitted and the prompt reads feedback, the AI run's manifest records the
-- learnings version and the companies sent.
create function private.begin_autonomous_sourcing_target_list_research_v2(
  p_build_id uuid,
  p_claim_token uuid
)
returns table (
  outcome text,
  ai_run_id uuid,
  prompt_version_id uuid,
  model text,
  prompt_template text,
  output_schema_json jsonb,
  reasoning_effort text,
  context_json jsonb
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  begun record;
  build_role_id uuid;
  policy_record app.autonomous_sourcing_policy_versions%rowtype;
  reads_feedback boolean;
  learnings_version uuid;
  approved_value jsonb;
  approved_ids jsonb;
  learnings_value jsonb;
begin
  select first_row.* into begun
  from private.begin_autonomous_sourcing_target_list_research(
    p_build_id, p_claim_token) as first_row;

  if begun.outcome is distinct from 'admitted' then
    return query select begun.outcome, begun.ai_run_id, begun.prompt_version_id,
      begun.model, begun.prompt_template, begun.output_schema_json,
      begun.reasoning_effort, begun.context_json;
    return;
  end if;

  select prompt_row.version_number >= 2 into reads_feedback
  from app.ai_prompt_versions as prompt_row
  where prompt_row.id = begun.prompt_version_id;
  if not coalesce(reads_feedback, false) then
    return query select begun.outcome, begun.ai_run_id, begun.prompt_version_id,
      begun.model, begun.prompt_template, begun.output_schema_json,
      begun.reasoning_effort,
      begun.context_json || pg_catalog.jsonb_build_object(
        'approvedCompanies', '[]'::jsonb, 'learnings', '[]'::jsonb);
    return;
  end if;

  -- The first door holds the build.
  select build_row.role_id into build_role_id
  from app.autonomous_sourcing_target_list_builds as build_row
  where build_row.id = p_build_id;
  select policy_row.* into policy_record
  from private.current_autonomous_sourcing_policy() as policy_row;
  learnings_version :=
    private.autonomous_sourcing_current_learnings_version(build_role_id);

  select
    coalesce(pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'name', picked.name, 'domain', picked.domain,
        'approvedCount', picked.approved_count)
      order by picked.approved_count desc, picked.name, picked.target_id),
      '[]'::jsonb),
    coalesce(pg_catalog.jsonb_agg(picked.target_id
      order by picked.approved_count desc, picked.name, picked.target_id),
      '[]'::jsonb)
  into approved_value, approved_ids
  from (
    select target_row.id as target_id, target_row.name as name,
      target_row.domain as domain, stats.approved_count as approved_count
    from private.autonomous_sourcing_company_approval_stats(build_role_id) as stats
    join app.autonomous_sourcing_target_companies as target_row
      on target_row.id = stats.target_company_id
      and target_row.role_id = build_role_id
    where stats.approved_count >= 1
      and not target_row.excluded
      and not private.autonomous_sourcing_target_is_excluded(
        build_role_id, target_row.id)
    order by stats.approved_count desc, target_row.name, target_row.id
    limit 20
  ) as picked;

  select coalesce(pg_catalog.jsonb_agg(line.display_text order by line.ordinal),
    '[]'::jsonb)
  into learnings_value
  from (
    select line_row.display_text, line_row.ordinal
    from app.autonomous_sourcing_learning_lines as line_row
    where line_row.learnings_version_id = learnings_version
      and line_row.role_id = build_role_id
    order by line_row.ordinal
    limit policy_record.learning_lines_max
  ) as line;

  update app.ai_runs as ai_row set
    input_manifest_json = ai_row.input_manifest_json
      || pg_catalog.jsonb_build_object(
        'learningsVersionId', learnings_version,
        'approvedTargetCompanyIds', approved_ids)
  where ai_row.id = begun.ai_run_id;

  return query select begun.outcome, begun.ai_run_id, begun.prompt_version_id,
    begun.model, begun.prompt_template, begun.output_schema_json,
    begun.reasoning_effort,
    begun.context_json || pg_catalog.jsonb_build_object(
      'approvedCompanies', approved_value, 'learnings', learnings_value);
end
$function$;

-- ---------------------------------------------------------------------------
-- 7. Comments
-- ---------------------------------------------------------------------------

comment on function private.autonomous_sourcing_company_approval_stats(uuid) is
  'PRO-648. For each target company of a Role with a decision, how many current non-sample decisions its results have and how many are approvals. A decision a later one supersedes is not current, and a decision on a result of the reject sample is left out. A result belongs to the company whose search found the person. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_company_low_approval(integer, integer, integer, integer) is
  'PRO-648. True when decided is at least the minimum and approved is under the percent of decided, in integers. The domain package holds the same rule; a pinned company is never dropped, which the caller checks. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_persona_reject_clusters(uuid, uuid, integer, integer) is
  'PRO-648. The wrong_level, wrong_background, job_hopper and location quick picks that repeat among the current non-sample rejects of the results found with one persona version: the total must reach the minimum and the code must be on at least the share of all of them, with a reject with no pick counted in the total. Most frequent first, ties in the order of that list. Helper, granted to no runtime.';
comment on function private.autonomous_sourcing_prompt_reads_feedback(text) is
  'PRO-648. True when the capability''s active, unretired prompt is version 2 or later, the first written to read approval and reject feedback and the learnings. Helper, granted to no runtime.';
comment on function private.apply_autonomous_sourcing_company_approval(uuid) is
  'PRO-648. Puts back to queued the dropped low_approval companies of a cycle''s Role that are now pinned or no longer below the bar, then drops the queued, unpinned, not removed and not excluded companies that are, with the cycle''s own policy version; each change bumps the company''s lock version and writes one audit row with ids and counts. Called by the persona plan under the cycle''s lock. Returns how many companies were dropped. Helper, granted to no runtime.';
comment on function private.load_autonomous_sourcing_target_list_v2(uuid, uuid, uuid) is
  'PRO-648. Web only. load_autonomous_sourcing_target_list, plus each company''s approval (decided and approved counts of its current non-sample decisions), the stored status reason including low_approval, and the current policy''s drop rule. Any other outcome is the first door''s. Writes nothing.';
comment on function private.begin_autonomous_sourcing_persona_v2(uuid, uuid, uuid) is
  'PRO-648. Worker only. begin_autonomous_sourcing_persona, plus the feedback in its input: the company''s newest persona, the quick-pick clusters its plan recorded, and the lines of the learnings version the cycle pinned; codes and counts only. The feedback is empty while the active prompt is version 1. Any other outcome is the first door''s, with nulls.';
comment on function private.begin_autonomous_sourcing_target_list_research_v2(uuid, uuid) is
  'PRO-648. Worker only. begin_autonomous_sourcing_target_list_research, plus the companies a Member liked (at most 20, with their approval counts) and the Role''s current learnings lines in its context. Both are empty while the active prompt is version 1. Any other outcome is the first door''s, with nulls.';

-- ---------------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------------

revoke all privileges on function private.autonomous_sourcing_company_approval_stats(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_company_low_approval(integer, integer, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_persona_reject_clusters(uuid, uuid, integer, integer)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.autonomous_sourcing_prompt_reads_feedback(text)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.apply_autonomous_sourcing_company_approval(uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.load_autonomous_sourcing_target_list_v2(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_persona_v2(uuid, uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;
revoke all privileges on function private.begin_autonomous_sourcing_target_list_research_v2(uuid, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_release_operator, provena_backup;

grant execute on function private.load_autonomous_sourcing_target_list_v2(uuid, uuid, uuid)
to provena_web;
grant execute on function private.begin_autonomous_sourcing_persona_v2(uuid, uuid, uuid)
to provena_worker;
grant execute on function private.begin_autonomous_sourcing_target_list_research_v2(uuid, uuid)
to provena_worker;

-- ---------------------------------------------------------------------------
-- 9. Self-check
-- ---------------------------------------------------------------------------

do $check$
declare
  helper text;
begin
  if (select policy_row.company_drop_min_decisions || ':'
        || policy_row.company_drop_max_approval_percent || ':'
        || policy_row.persona_rewrite_min_rejects || ':'
        || policy_row.persona_rewrite_share_percent
      from app.autonomous_sourcing_policy_versions as policy_row
      where policy_row.version_number = 1) is distinct from '10:10:3:50' then
    raise exception 'Policy version 1 does not read 10 decisions, 10 percent, 3 rejects and 50 percent.';
  end if;

  if (select pg_catalog.count(*) from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conname in (
        'autonomous_sourcing_policy_versions_approval_rules_check',
        'autonomous_sourcing_target_companies_status_reason_check',
        'autonomous_sourcing_cycle_personas_rewrite_check')
        and constraint_row.convalidated) <> 3 then
    raise exception 'An approval learning check is missing or not validated.';
  end if;

  -- Every marker applied, and the text each replaced gone.
  if pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.autonomous_sourcing_target_order(uuid)'::pg_catalog.regprocedure),
      'autonomous_sourcing_company_approval_stats') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_autonomous_sourcing_persona_stage(uuid)'::pg_catalog.regprocedure),
      'private.apply_autonomous_sourcing_company_approval(cycle_record.id)') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_autonomous_sourcing_persona_stage(uuid)'::pg_catalog.regprocedure),
      'persona_reused, settled_at, rewrite_reason_codes') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.claim_autonomous_sourcing_persona_stage(uuid)'::pg_catalog.regprocedure),
      'autonomous_sourcing_prompt_reads_feedback') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_target_list(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'nullif(scoped.status_reason, ''low_approval'')') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.load_autonomous_sourcing_role(uuid,uuid,uuid)'::pg_catalog.regprocedure),
      'nullif(listed.status_reason, ''low_approval'')') = 0
    or pg_catalog.strpos(pg_catalog.pg_get_functiondef(
      'private.edit_autonomous_sourcing_target(text,uuid,uuid,uuid,uuid,boolean,bigint,uuid,uuid)'::pg_catalog.regprocedure),
      '''requeued'', was_requeued') = 0 then
    raise exception 'A patched autonomous sourcing body does not read as expected.';
  end if;

  if exists (
    select 1
    from (values ('provena_worker'), ('provena_backup'), ('provena_release_operator'),
      ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
      ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
    where pg_catalog.has_function_privilege(runtime_role.role_name,
      'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)', 'EXECUTE'))
    or not pg_catalog.has_function_privilege('provena_web',
      'private.load_autonomous_sourcing_target_list_v2(uuid,uuid,uuid)', 'EXECUTE')
    or exists (
      select 1
      from (values ('provena_web'), ('provena_backup'), ('provena_release_operator'),
        ('anon'), ('authenticated'), ('service_role'), ('authenticator'),
        ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      cross join (values
        ('private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)'),
        ('private.begin_autonomous_sourcing_target_list_research_v2(uuid,uuid)')
      ) as doors(signature)
      where pg_catalog.has_function_privilege(runtime_role.role_name, doors.signature, 'EXECUTE'))
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.begin_autonomous_sourcing_persona_v2(uuid,uuid,uuid)', 'EXECUTE')
    or not pg_catalog.has_function_privilege('provena_worker',
      'private.begin_autonomous_sourcing_target_list_research_v2(uuid,uuid)', 'EXECUTE') then
    raise exception 'An approval learning door is callable by the wrong runtime.';
  end if;

  foreach helper in array array[
    'private.autonomous_sourcing_company_approval_stats(uuid)',
    'private.autonomous_sourcing_company_low_approval(integer,integer,integer,integer)',
    'private.autonomous_sourcing_persona_reject_clusters(uuid,uuid,integer,integer)',
    'private.autonomous_sourcing_prompt_reads_feedback(text)',
    'private.apply_autonomous_sourcing_company_approval(uuid)'
  ] loop
    if exists (
      select 1
      from (values ('provena_web'), ('provena_worker'), ('provena_backup'),
        ('provena_release_operator'), ('anon'), ('authenticated'), ('service_role'),
        ('authenticator'), ('supabase_auth_admin'), ('public')) as runtime_role(role_name)
      where pg_catalog.has_function_privilege(runtime_role.role_name, helper, 'EXECUTE')
    ) then
      raise exception 'An approval learning helper is callable by a runtime role: %', helper;
    end if;
  end loop;
end
$check$;

-- Additive for a deployed build: four defaulted policy columns no deployed door
-- lists or returns, a status reason the first Companies and Role doors never
-- return, a nullable column on the cycle personas, a plan that only writes the new
-- reason, and a changed order and pin that keep every signature, result shape and
-- outcome. The first begin doors are unchanged, and the new doors are called only
-- by the new builds. The web and worker minimums move to this revision for those
-- calls, and the ledger floor stays.
insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261122023718', '20261117030958', null);

reset search_path;
reset role;

commit;
