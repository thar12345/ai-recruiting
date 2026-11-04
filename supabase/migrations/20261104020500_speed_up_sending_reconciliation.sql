begin;
set local lock_timeout = '5s';
set local statement_timeout = '120s';
set role provena_migrator;
set search_path = '';

-- Recovery discovery decided completeness by calling
-- private.sequence_completion_send_time once per active enrollment. That is a
-- security-definer SQL function whose own nested SQL functions (current plan
-- steps, slot send time, plan source) are parsed and planned again on every
-- call, so one recovery pass cost milliseconds per active enrollment before it
-- found nothing to complete. The same decision is now one correlated predicate
-- in the discovery query: every current plan step (the open plan's steps, or the
-- campaign's steps when the enrollment was never replanned) has a slot
-- fulfillment or an applied, attributed send whose execution maps to that
-- position (its own step in the enrolled version, or any plan step bound to it).
-- complete_sequence_from_send_facts still re-derives the completion time from the
-- function and refuses without evidence, so discovery can only ever be a
-- cheaper filter in front of the unchanged completion rules. Ordering, the
-- bound, FOR UPDATE OF member SKIP LOCKED and the lock order are untouched.
do $reconcile$
declare
  definition text;
  old_fragment constant text := E'      and private.sequence_completion_send_time(enrollment.id) is not null\n';
  new_fragment constant text := $replacement$      and exists(select 1 from (
        select plan_step.provider_position
        from app.sequence_send_plans plan
        join app.sequence_send_plan_steps plan_step on plan_step.plan_id=plan.id
        where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null
        union all
        select step.position::integer
        from app.campaign_steps step
        where step.campaign_version_id=enrollment.campaign_version_id
          and not exists(select 1 from app.sequence_send_plans plan
            where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null)
      ) current_step)
      and not exists(select 1 from (
        select plan_step.provider_position
        from app.sequence_send_plans plan
        join app.sequence_send_plan_steps plan_step on plan_step.plan_id=plan.id
        where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null
        union all
        select step.position::integer
        from app.campaign_steps step
        where step.campaign_version_id=enrollment.campaign_version_id
          and not exists(select 1 from app.sequence_send_plans plan
            where plan.sequence_enrollment_id=enrollment.id and plan.superseded_at is null)
      ) current_step
      where not exists(select 1 from app.sequence_slot_fulfillments fulfillment
          where fulfillment.sequence_enrollment_id=enrollment.id
            and fulfillment.provider_position=current_step.provider_position)
        and not exists(select 1 from app.sending_observations observation
          join app.sequence_step_executions execution on execution.id=observation.sequence_step_execution_id
          where observation.sequence_enrollment_id=enrollment.id
            and execution.sequence_enrollment_id=enrollment.id
            and observation.kind='send' and observation.application_state='applied'
            and observation.association_state='attributed'
            and (exists(select 1 from app.campaign_steps source_step
                where source_step.id=execution.campaign_step_id
                  and execution.campaign_version_id=enrollment.campaign_version_id
                  and source_step.position::integer=current_step.provider_position)
              or exists(select 1 from app.sequence_send_plan_steps source_plan_step
                join app.sequence_send_plans source_plan on source_plan.id=source_plan_step.plan_id
                where source_plan_step.sequence_step_execution_id=execution.id
                  and source_plan_step.provider_position=current_step.provider_position))))
$replacement$;
begin
  definition := pg_catalog.pg_get_functiondef('private.reconcile_sequence_completions(integer)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, old_fragment, '')))
      / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Sequence completion recovery boundary drifted.';
  end if;
  execute pg_catalog.replace(definition, old_fragment, new_fragment);
end
$reconcile$;

-- Resolving one outbound resource to its candidate executions joins a dozen
-- tables and lateral set-returning functions. With the default join collapse
-- limit PostgreSQL planned those statements for over a second on every call
-- (planning, not execution, dominated). Both statements are written in a
-- selective order, starting from one observation by primary key, so planning
-- them in the written order is correct and cheap. Only the planner setting
-- changes; no statement text or result changes.
alter function private.sending_outbound_execution_candidates(uuid)
  set join_collapse_limit = 1;
alter function private.acknowledge_sending_outbound_evidence_before_replanning(
  uuid,text,text,text,text,text,text,text,text,timestamptz,timestamptz,text,uuid[],text,timestamptz)
  set join_collapse_limit = 1;

-- Effective-subject discovery joins retained outbound evidence to an observation
-- by connection and observation_ids = jsonb_build_array(observation.id). Only the
-- (provider_connection_id, provider_resource_id) key could serve that join, so
-- every probe read every retained row of the connection. The lookup is exact
-- equality on the stored array, which a btree on the jsonb column serves.
create index sending_outbound_evidence_connection_observations_idx
  on app.sending_outbound_evidence_acknowledgements (provider_connection_id, observation_ids);
comment on index app.sending_outbound_evidence_connection_observations_idx is
  'Serves the exact observation_ids lookup used when resolving the effective subject of a sequence step.';

-- The slot fulfillment resolver counted the candidate executions (bounded at 51)
-- and then evaluated the same costly function again to match them. One bounded
-- read now serves both, with the same refusal above 50 candidates and the same
-- matching rule.
do $fulfill$
declare
  definition text;
  old_fragment constant text := $old$  select count(*) into candidate_count from (
    select 1 from private.sending_outbound_execution_candidates(p_observation_id) limit 51) bounded;
  if candidate_count>50 then return 'unresolved'; end if;
  select array_agg(distinct candidate.sequence_step_execution_id order by candidate.sequence_step_execution_id),
    array_agg(distinct candidate.provider_position order by candidate.provider_position)
  into candidates,positions from private.sending_outbound_execution_candidates(p_observation_id) candidate
  where candidate.provider_step=evidence.provider_step and candidate.subject=evidence.subject
    and private.sending_bodies_match(candidate.body_text,evidence.body_text);
$old$;
  new_fragment constant text := $new$  with bounded as materialized (
    select * from private.sending_outbound_execution_candidates(p_observation_id) limit 51)
  select pg_catalog.count(*),
    pg_catalog.array_agg(distinct candidate.sequence_step_execution_id order by candidate.sequence_step_execution_id)
      filter (where candidate.provider_step=evidence.provider_step and candidate.subject=evidence.subject
        and private.sending_bodies_match(candidate.body_text,evidence.body_text)),
    pg_catalog.array_agg(distinct candidate.provider_position order by candidate.provider_position)
      filter (where candidate.provider_step=evidence.provider_step and candidate.subject=evidence.subject
        and private.sending_bodies_match(candidate.body_text,evidence.body_text))
  into candidate_count,candidates,positions from bounded candidate;
  if candidate_count>50 then return 'unresolved'; end if;
$new$;
begin
  definition := pg_catalog.pg_get_functiondef(
    'private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)'::pg_catalog.regprocedure);
  if (pg_catalog.length(definition) - pg_catalog.length(pg_catalog.replace(definition, old_fragment, '')))
      / pg_catalog.length(old_fragment) <> 1 then
    raise exception 'Outbound evidence slot fulfillment boundary drifted.';
  end if;
  execute pg_catalog.replace(definition, old_fragment, new_fragment);
end
$fulfill$;

do $check$
begin
  if pg_catalog.to_regprocedure('private.reconcile_sequence_completions(integer)') is null
    or pg_catalog.to_regprocedure('private.fulfill_sequence_slot_from_outbound_evidence(uuid,text,uuid)') is null
    or pg_catalog.to_regclass('app.sending_outbound_evidence_connection_observations_idx') is null
    or not pg_catalog.has_function_privilege('provena_worker', 'private.reconcile_sequence_completions(integer)', 'execute')
    or pg_catalog.has_function_privilege('provena_web', 'private.reconcile_sequence_completions(integer)', 'execute') then
    raise exception 'Sending reconciliation objects are missing or lost their worker-only grants.';
  end if;
end
$check$;

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20261104020500', '20261101021046', null);
reset search_path;
reset role;
commit;
