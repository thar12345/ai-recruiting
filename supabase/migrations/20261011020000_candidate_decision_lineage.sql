begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';
set role provena_migrator;
set search_path = '';

-- ---------------------------------------------------------------------------
-- PRO-345: the candidacy outcome lineage read model.
--
-- A review decision reaches its outcome through four to six joins across
-- review, sourcing, submissions, conversations and replies. This door follows
-- each terminal Approve or Reject through all of them and returns identifiers
-- only, so coverage of the chain is measurable and a later export has one
-- source. It writes nothing and returns no profile data or free text.
--
-- The first caller will be the coverage job on the worker runtime; the door is
-- granted to provena_worker alone and takes no actor, as the other worker
-- report reads do.
-- ---------------------------------------------------------------------------

create function private.load_candidate_decision_lineage(
  p_role_id uuid,
  p_company_id uuid,
  p_since timestamptz,
  p_limit integer,
  p_after_review_action_id uuid
)
returns table (
  review_action_id uuid,
  action app.review_action,
  decided_at timestamptz,
  actor_member_id uuid,
  decision_feedback_event_id uuid,
  bulk_operation_id uuid,
  sourcing_run_result_id uuid,
  candidacy_id uuid,
  role_id uuid,
  company_id uuid,
  person_id uuid,
  profile_snapshot_id uuid,
  sourcing_run_id uuid,
  run_parent_run_id uuid,
  run_lineage_root_run_id uuid,
  strategy_id uuid,
  strategy_version_id uuid,
  strategy_version_ai_run_id uuid,
  strategy_role_brain_version_id uuid,
  strategy_company_brain_version_id uuid,
  run_role_brain_version_id uuid,
  run_company_brain_version_id uuid,
  candidate_evaluation_id uuid,
  judge_ai_run_id uuid,
  judge_prompt_version_id uuid,
  candidacy_state app.candidate_pipeline_state,
  candidacy_state_event_id uuid,
  submission_id uuid,
  submission_decision_id uuid,
  submission_decision_correction_id uuid,
  reply_message_id uuid,
  reply_label app.reply_label,
  reply_label_source text,
  reply_label_event_id uuid,
  -- text, not app.feedback_kind[]: a function that names the enum in its return
  -- type blocks the drop-and-recreate swap of that enum (20261011040000).
  feedback_kinds text[],
  post_intro_state app.candidate_pipeline_state,
  post_intro_state_event_id uuid
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  cursor_occurred_at timestamptz;
  cursor_review_action_id uuid;
begin
  if (p_role_id is null) = (p_company_id is null)
    or p_limit is null or p_limit not between 1 and 500
  then
    raise exception using errcode = '22023',
      message = 'Invalid candidate decision lineage page.';
  end if;

  if p_after_review_action_id is not null then
    select cursor_row.occurred_at, cursor_row.id
    into cursor_occurred_at, cursor_review_action_id
    from app.review_actions as cursor_row
    where cursor_row.id = p_after_review_action_id
      and cursor_row.action in ('approve'::app.review_action, 'reject'::app.review_action);
    if not found then
      raise exception using errcode = '22023',
        message = 'Invalid candidate decision lineage page.';
    end if;
  end if;

  return query
  select
    review.id,
    review.action,
    review.occurred_at,
    review.actor_member_id,
    review.feedback_event_id,
    review.bulk_operation_id,
    result.id,
    review.candidacy_id,
    result.role_id,
    role_row.company_id,
    result.person_id,
    result.profile_snapshot_id,
    result.sourcing_run_id,
    run.parent_run_id,
    run.lineage_root_run_id,
    run.strategy_id,
    result.strategy_version_id,
    strategy_version.ai_run_id,
    strategy_version.role_brain_version_id,
    strategy_version.company_brain_version_id,
    run.role_brain_version_id,
    run.company_brain_version_id,
    evaluation.id,
    judge.id,
    judge.prompt_version_id,
    candidacy.current_pipeline_state,
    candidacy.current_state_event_id,
    submission.id,
    decision.id,
    correction.id,
    reply.message_id,
    reply.current_label,
    reply.current_label_source,
    label_event.id,
    feedback.kinds,
    post_intro.to_state,
    post_intro.id
  from app.review_actions as review
  join app.sourcing_run_results as result
    on result.id = review.sourcing_run_result_id
    and result.candidacy_id = review.candidacy_id
  join app.roles as role_row on role_row.id = result.role_id
  join app.sourcing_runs as run on run.id = result.sourcing_run_id
  join app.strategy_versions as strategy_version on strategy_version.id = result.strategy_version_id
  join app.candidacies as candidacy on candidacy.id = review.candidacy_id
  left join app.candidate_evaluations as evaluation
    on evaluation.sourcing_run_result_id = result.id
    and evaluation.strategy_version_id = result.strategy_version_id
  left join app.ai_runs as judge on judge.id = evaluation.ai_run_id
  left join lateral (
    select latest_submission.id
    from app.submissions as latest_submission
    where latest_submission.candidacy_id = review.candidacy_id
    order by latest_submission.attempt_number desc
    limit 1
  ) as submission on true
  left join app.submission_decisions as decision on decision.submission_id = submission.id
  left join lateral (
    select latest_correction.id
    from app.submission_decision_corrections as latest_correction
    where latest_correction.submission_id = submission.id
    order by latest_correction.submission_lock_version desc
    limit 1
  ) as correction on true
  left join lateral (
    select latest_reply.message_id, latest_reply.current_label, latest_reply.current_label_source
    from app.replies as latest_reply
    join app.messages as reply_message on reply_message.id = latest_reply.message_id
    where reply_message.candidacy_id = review.candidacy_id
    order by latest_reply.received_at desc, latest_reply.message_id desc
    limit 1
  ) as reply on true
  left join lateral (
    select latest_label_event.id
    from app.reply_label_events as latest_label_event
    where latest_label_event.reply_message_id = reply.message_id
    order by latest_label_event.occurred_at desc, latest_label_event.id desc
    limit 1
  ) as label_event on true
  cross join lateral (
    select coalesce(
      pg_catalog.array_agg(feedback_row.kind::text order by feedback_row.occurred_at, feedback_row.id),
      '{}'::text[]) as kinds
    from app.feedback_events as feedback_row
    where feedback_row.candidacy_id = review.candidacy_id
  ) as feedback
  left join lateral (
    select state_event.id, state_event.to_state
    from app.candidate_state_events as state_event
    where state_event.candidacy_id = review.candidacy_id
      and state_event.to_state in (
        'introduced'::app.candidate_pipeline_state, 'scheduled'::app.candidate_pipeline_state,
        'interviewing'::app.candidate_pipeline_state, 'offer'::app.candidate_pipeline_state)
    order by state_event.sequence_number desc
    limit 1
  ) as post_intro on true
  where review.action in ('approve'::app.review_action, 'reject'::app.review_action)
    and (p_role_id is null or result.role_id = p_role_id)
    and (p_company_id is null or role_row.company_id = p_company_id)
    and (p_since is null or review.occurred_at >= p_since)
    and (p_after_review_action_id is null
      or (review.occurred_at, review.id) > (cursor_occurred_at, cursor_review_action_id))
  order by review.occurred_at, review.id
  limit p_limit;
end
$function$;

revoke all privileges on function private.load_candidate_decision_lineage(uuid, uuid, timestamptz, integer, uuid)
from public, anon, authenticated, service_role, authenticator, supabase_auth_admin,
  provena_web, provena_worker, provena_backup;
grant execute on function private.load_candidate_decision_lineage(uuid, uuid, timestamptz, integer, uuid)
to provena_worker;

comment on function private.load_candidate_decision_lineage(uuid, uuid, timestamptz, integer, uuid) is
  'PRO-345. Keyset page (at most 500) of terminal Approve and Reject decisions for exactly one of a Role or a Company, ordered by decision time then review action id, each followed through its sourcing result, run, strategy version, Role and Company Brain versions and judge run to the latest Candidacy state, client decision and correction, reply label and its source, feedback kinds and post-intro state. One row per decision; a link that does not exist for it is null, and feedback_kinds is empty. judge_ai_run_id is null when the result was never judged (for example a checklist-only evaluation). Identifiers, enum values and timestamps only: no profile data, names, free text or json. Stored skip actions are excluded. Worker runtime only; takes no actor because it backs a coverage report, not a Member screen.';

-- What the lineage joins on must be exactly where this migration leaves it.
do $check$
declare
  door pg_catalog.pg_proc%rowtype;
begin
  if (select pg_catalog.count(*)
    from (values
      ('review_actions', 'feedback_event_id'), ('review_actions', 'bulk_operation_id'),
      ('sourcing_run_results', 'strategy_version_id'), ('sourcing_runs', 'lineage_root_run_id'),
      ('strategy_versions', 'ai_run_id'), ('candidate_evaluations', 'ai_run_id'),
      ('ai_runs', 'prompt_version_id'), ('candidacies', 'current_state_event_id'),
      ('submissions', 'attempt_number'), ('submission_decisions', 'submission_id'),
      ('submission_decision_corrections', 'submission_lock_version'),
      ('replies', 'current_label_source'), ('reply_label_events', 'reply_message_id'),
      ('feedback_events', 'candidacy_id'), ('candidate_state_events', 'sequence_number'),
      ('messages', 'candidacy_id')) as needed(table_name, column_name)
    join pg_catalog.pg_attribute as attribute
      on attribute.attrelid = pg_catalog.to_regclass('app.' || needed.table_name)
      and attribute.attname = needed.column_name
      and not attribute.attisdropped) <> 16
  then
    raise exception 'PRO-345: a column the decision lineage joins on is missing';
  end if;

  select proc.* into door
  from pg_catalog.pg_proc as proc
  where proc.oid = pg_catalog.to_regprocedure(
    'private.load_candidate_decision_lineage(uuid,uuid,timestamptz,integer,uuid)');
  if door.oid is null
    or not door.prosecdef
    or door.proowner <> 'provena_migrator'::pg_catalog.regrole
    or door.proconfig is distinct from array['search_path=""']
  then
    raise exception 'PRO-345: the decision lineage door is not a migrator-owned security definer with an empty search path';
  end if;
end
$check$;

insert into app.schema_revisions (revision, minimum_runtime_revision, release_sha)
values ('20261011020000', '20261010000000', null);

reset search_path;
reset role;

commit;
