begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-354: bias-audit readiness for the protected-attribute checklist rules.
--
-- inferred_gender and estimated_age stay usable as checklist rules, but their
-- evidence is audit-only. This report door lists every checklist strategy
-- version that carries one of them, with the runs, results and terminal
-- decisions that ran on it, so an audit can see where they are used. It writes
-- nothing and returns identifiers, booleans, counts and timestamps only.
-- ---------------------------------------------------------------------------

create function private.strategy_version_checklist_rule_kinds(p_filters_json jsonb)
returns table (rule_kind text)
language sql
stable
security definer
set search_path = ''
as $function$
  with recursive node(value) as (
    select requirement.value -> 'rule'
    from pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(p_filters_json -> 'requirements') = 'array'
        then p_filters_json -> 'requirements' else '[]'::jsonb end) as requirement(value)
    union all
    select child.value
    from node
    cross join lateral pg_catalog.jsonb_array_elements(
      case when pg_catalog.jsonb_typeof(node.value -> 'rules') = 'array'
        then node.value -> 'rules' else '[]'::jsonb end) as child(value)
    where node.value ->> 'kind' = 'group'
  )
  select distinct node.value ->> 'kind'
  from node
  where pg_catalog.jsonb_typeof(node.value) = 'object'
    and node.value ->> 'kind' is not null
    and node.value ->> 'kind' <> 'group';
$function$;

comment on function private.strategy_version_checklist_rule_kinds(jsonb) is
  'PRO-354. Distinct leaf predicate kinds of a checklist version''s requirements, descending group rules, mirroring forEachSourcingChecklistPredicate (@provena/contracts). Empty for a legacy version.';

revoke all privileges on function private.strategy_version_checklist_rule_kinds(jsonb)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;

create function private.load_protected_attribute_rule_usage(
  p_company_id uuid,
  p_since timestamptz,
  p_limit integer,
  p_after_strategy_version_id uuid
)
returns table (
  strategy_version_id uuid,
  strategy_id uuid,
  role_id uuid,
  company_id uuid,
  version_created_at timestamptz,
  has_inferred_gender boolean,
  has_estimated_age boolean,
  run_count integer,
  completed_run_count integer,
  result_count integer,
  evidenced_result_count integer,
  decision_count integer,
  approve_count integer,
  reject_count integer,
  latest_decided_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cursor_created_at timestamptz;
  cursor_strategy_version_id uuid;
begin
  if p_limit is null or p_limit not between 1 and 500 then
    raise exception using errcode = '22023',
      message = 'Invalid protected attribute rule usage page.';
  end if;

  if p_after_strategy_version_id is not null then
    select cursor_row.created_at, cursor_row.id
    into cursor_created_at, cursor_strategy_version_id
    from app.strategy_versions as cursor_row
    where cursor_row.id = p_after_strategy_version_id;
    if not found then
      raise exception using errcode = '22023',
        message = 'Invalid protected attribute rule usage page.';
    end if;
  end if;

  return query
  select
    version.id,
    version.strategy_id,
    strategy.role_id,
    role_row.company_id,
    version.created_at,
    kinds.has_inferred_gender,
    kinds.has_estimated_age,
    runs.run_count,
    runs.completed_run_count,
    results.result_count,
    results.evidenced_result_count,
    decisions.decision_count,
    decisions.approve_count,
    decisions.reject_count,
    decisions.latest_decided_at
  from app.strategy_versions as version
  join app.strategies as strategy on strategy.id = version.strategy_id
  join app.roles as role_row on role_row.id = strategy.role_id
  cross join lateral (
    select
      coalesce(pg_catalog.bool_or(kind.rule_kind = 'inferred_gender'), false) as has_inferred_gender,
      coalesce(pg_catalog.bool_or(kind.rule_kind = 'estimated_age'), false) as has_estimated_age
    from private.strategy_version_checklist_rule_kinds(version.filters_json) as kind
  ) as kinds
  cross join lateral (
    select
      pg_catalog.count(*)::integer as run_count,
      (pg_catalog.count(*) filter (where run.status = 'completed'::app.run_status))::integer
        as completed_run_count
    from app.sourcing_runs as run
    where run.strategy_version_id = version.id
  ) as runs
  cross join lateral (
    select
      pg_catalog.count(*)::integer as result_count,
      (pg_catalog.count(*) filter (where
        exists (
          select 1
          from app.candidate_evaluations as evaluation
          cross join lateral pg_catalog.jsonb_array_elements(
            case when pg_catalog.jsonb_typeof(evaluation.checklist_evidence_json -> 'requirements') = 'array'
              then evaluation.checklist_evidence_json -> 'requirements' else '[]'::jsonb end
          ) as requirement(value)
          where evaluation.sourcing_run_result_id = result.id
            and evaluation.evaluation_kind = 'checklist'
            and (requirement.value -> 'evidence' ->> 'inferredGender' is not null
              or requirement.value -> 'evidence' ->> 'estimatedAge' is not null))
        or exists (
          select 1
          from pg_catalog.jsonb_array_elements(
            case when pg_catalog.jsonb_typeof(result.code_checklist_evidence_json -> 'requirements') = 'array'
              then result.code_checklist_evidence_json -> 'requirements' else '[]'::jsonb end
          ) as requirement(value)
          where requirement.value -> 'evidence' ->> 'inferredGender' is not null
            or requirement.value -> 'evidence' ->> 'estimatedAge' is not null)
      ))::integer as evidenced_result_count
    from app.sourcing_run_results as result
    where result.strategy_version_id = version.id
  ) as results
  cross join lateral (
    select
      pg_catalog.count(*)::integer as decision_count,
      (pg_catalog.count(*) filter (where review.action = 'approve'::app.review_action))::integer
        as approve_count,
      (pg_catalog.count(*) filter (where review.action = 'reject'::app.review_action))::integer
        as reject_count,
      pg_catalog.max(review.occurred_at) as latest_decided_at
    from app.review_actions as review
    join app.sourcing_run_results as decided
      on decided.id = review.sourcing_run_result_id
    where decided.strategy_version_id = version.id
      and review.action in ('approve'::app.review_action, 'reject'::app.review_action)
  ) as decisions
  where version.filters_json ->> 'kind' = 'checklist'
    and (kinds.has_inferred_gender or kinds.has_estimated_age)
    and (p_company_id is null or role_row.company_id = p_company_id)
    and (p_since is null or version.created_at >= p_since)
    and (p_after_strategy_version_id is null
      or (version.created_at, version.id) > (cursor_created_at, cursor_strategy_version_id))
  order by version.created_at, version.id
  limit p_limit;
end
$function$;

revoke all privileges on function private.load_protected_attribute_rule_usage(uuid, timestamptz, integer, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_protected_attribute_rule_usage(uuid, timestamptz, integer, uuid)
to provena_worker;

comment on function private.load_protected_attribute_rule_usage(uuid, timestamptz, integer, uuid) is
  'PRO-354. Keyset page (at most 500) of checklist strategy versions whose requirements contain an inferred_gender or estimated_age rule at any group depth, optionally for one Company and from a creation time, ordered by creation time then version id. Each row carries the Role and Company ids, which of the two rules it holds, and counts of runs, completed runs, results, results whose stored checklist evidence holds an inferred gender or estimated age value, terminal Approve and Reject decisions (skips excluded) and the latest decision time. The staged code_checklist_evidence_json is counted because nothing clears it after a run settles. Identifiers, booleans, counts and timestamps only: no names, profile data or free text. Worker runtime only; takes no actor because it backs an audit report, not a Member screen.';

-- What the report joins on must be exactly where this migration leaves it.
do $check$
declare
  routine pg_catalog.pg_proc%rowtype;
begin
  if (select pg_catalog.count(*)
    from (values
      ('strategy_versions', 'filters_json'), ('strategy_versions', 'created_at'),
      ('strategies', 'role_id'), ('roles', 'company_id'),
      ('sourcing_runs', 'strategy_version_id'), ('sourcing_runs', 'status'),
      ('sourcing_run_results', 'strategy_version_id'),
      ('sourcing_run_results', 'code_checklist_evidence_json'),
      ('candidate_evaluations', 'sourcing_run_result_id'),
      ('candidate_evaluations', 'checklist_evidence_json'),
      ('candidate_evaluations', 'evaluation_kind'),
      ('review_actions', 'occurred_at')) as needed(table_name, column_name)
    join pg_catalog.pg_attribute as attribute
      on attribute.attrelid = pg_catalog.to_regclass('app.' || needed.table_name)
      and attribute.attname = needed.column_name
      and not attribute.attisdropped) <> 12
  then
    raise exception 'PRO-354: a column the protected attribute rule usage report joins on is missing';
  end if;

  for routine in
    select proc.*
    from pg_catalog.pg_proc as proc
    where proc.oid in (
      pg_catalog.to_regprocedure('private.strategy_version_checklist_rule_kinds(jsonb)'),
      pg_catalog.to_regprocedure('private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'))
  loop
    if not routine.prosecdef
      or routine.proowner <> 'provena_migrator'::pg_catalog.regrole
      or routine.proconfig is distinct from array['search_path=""']
    then
      raise exception 'PRO-354: a protected attribute rule usage function is not a migrator-owned security definer with an empty search path';
    end if;
  end loop;
  if (select pg_catalog.count(*)
    from pg_catalog.pg_proc as proc
    where proc.oid in (
      pg_catalog.to_regprocedure('private.strategy_version_checklist_rule_kinds(jsonb)'),
      pg_catalog.to_regprocedure('private.load_protected_attribute_rule_usage(uuid,timestamptz,integer,uuid)'))) <> 2
  then
    raise exception 'PRO-354: a protected attribute rule usage function is missing';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261012150800', '20261010000000', null);

reset search_path;
reset role;

commit;
