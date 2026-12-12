-- Verifies migration 20260917042941 left no dropped Strategy/Sourcing object
-- reachable: the dropped tables and functions do not exist, no surviving
-- `private` function body still names one of them, and the eleven restored
-- baseline shell tables carry exactly their baseline columns, plus F6's
-- three additive columns on `sourcing_runs` (20260918222914), F7's three on
-- `sourcing_run_results` (20260919120000), PRO-296's evaluation_kind on
-- `candidate_evaluations` (20260923073824), S2 (PRO-301)'s nine
-- additive scan columns on `sourcing_runs` (20260926120000), and S5a
-- (PRO-303)'s six lineage columns on `sourcing_runs` plus one on
-- `sourcing_run_results` (20260929000000), and S6 (PRO-305)'s staged
-- code_checklist_evidence_json on `sourcing_run_results` (20260930000000), and
-- PRO-326's five thread columns on `strategies` and `strategy_id` on
-- `sourcing_runs` (20261008000000), and PRO-350's label_samples_drawn_at on
-- `sourcing_runs` (20261012150700), and PRO-481's prompt_text and
-- query_plan_json on `strategy_versions` and three cost and budget columns on
-- `sourcing_runs` (20261031000100).
begin;

select no_plan();

create temporary table dropped_v1_tables (
  name text primary key
) on commit drop;

insert into dropped_v1_tables (name)
values
  ('candidate_import_jobs'),
  ('candidate_import_lookup_receipts'),
  ('candidate_import_profile_references'),
  ('candidate_import_row_revisions'),
  ('candidate_signal_evaluations'),
  ('candidate_signal_policies'),
  ('company_events'),
  ('employer_fact_requests'),
  ('employer_facts'),
  ('person_identity_subjects'),
  ('sourcing_batch_runtime_policy'),
  ('sourcing_endpoint_call_gates'),
  ('sourcing_enrichment_authorizations'),
  ('sourcing_enrichment_policies'),
  ('sourcing_enrichment_work_items'),
  ('sourcing_evaluation_attempts'),
  ('sourcing_evaluation_call_permits'),
  ('sourcing_evaluation_replacement_authorizations'),
  ('sourcing_evaluation_work_items'),
  ('sourcing_provider_attempts'),
  ('sourcing_run_completion_revisions'),
  ('sourcing_run_continuations'),
  ('sourcing_run_jobs'),
  ('sourcing_run_retry_authorizations'),
  ('sourcing_run_retry_items'),
  ('sourcing_run_route_allocations'),
  ('sourcing_run_route_cohorts'),
  ('sourcing_run_route_policies'),
  ('sourcing_run_routes'),
  ('sourcing_run_terminal_actions'),
  ('sourcing_scoring_cost_policies'),
  ('sourcing_search_profile_references'),
  ('sourcing_search_quarantines'),
  ('sourcing_search_receipt_rows'),
  ('sourcing_search_receipts'),
  ('sourcing_search_replacement_authorizations'),
  ('sourcing_search_settlements'),
  ('sourcing_signal_probes'),
  ('sourcing_strategy_ai_invocation_policies'),
  ('strategy_agent_turns'),
  ('strategy_ai_submission_buckets'),
  ('strategy_ai_submission_policies'),
  ('strategy_change_proposals'),
  ('strategy_content_sources'),
  ('strategy_conversations'),
  ('strategy_criterion_evidence_profiles'),
  ('strategy_generation_attempt_refusals'),
  ('strategy_generation_candidates'),
  ('strategy_generation_jobs'),
  ('strategy_generation_refinement_advances'),
  ('strategy_generation_route_pools'),
  ('strategy_indexed_value_attempts'),
  ('strategy_indexed_value_checks'),
  ('strategy_message_sources'),
  ('strategy_messages'),
  ('strategy_pool_probes');

select is(
  (select pg_catalog.count(*)::integer from dropped_v1_tables),
  56,
  'the dropped-table inventory this test checks still names exactly fifty-six tables'
);

select ok(
  not exists(
    select 1
    from dropped_v1_tables expected
    inner join pg_catalog.pg_class relation
      on relation.relname = expected.name
    inner join pg_catalog.pg_namespace namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
  ),
  'no dropped Strategy or Sourcing table exists in app'
);

create temporary table restored_v1_shell_tables (
  name text primary key
) on commit drop;

insert into restored_v1_shell_tables (name)
values
  ('strategies'),
  ('strategy_versions'),
  ('strategy_criteria'),
  ('strategy_approvals'),
  ('strategy_expansion_proposals'),
  ('strategy_feedback_reviews'),
  ('strategy_feedback_review_inputs'),
  ('sourcing_runs'),
  ('sourcing_run_results'),
  ('candidate_evaluations'),
  ('criterion_evaluations');

select ok(
  (
    select pg_catalog.bool_and(
      exists(
        select 1
        from pg_catalog.pg_class relation
        inner join pg_catalog.pg_namespace namespace
          on namespace.oid = relation.relnamespace
        where namespace.nspname = 'app' and relation.relname = shell.name
      )
    )
    from restored_v1_shell_tables shell
  ),
  'every restored baseline shell table still exists in app'
);

-- Each restored shell's exact baseline column set, name and position, read
-- straight from the recreated table rather than retyped by hand here.
create temporary table restored_v1_shell_columns (
  table_name text not null,
  ordinal integer not null,
  column_name text not null,
  primary key (table_name, ordinal)
) on commit drop;

insert into restored_v1_shell_columns (table_name, ordinal, column_name)
values
  ('strategies', 1, 'id'),
  ('strategies', 2, 'role_id'),
  ('strategies', 3, 'current_version_id'),
  ('strategies', 4, 'latest_approved_version_id'),
  ('strategies', 5, 'lock_version'),
  ('strategies', 6, 'created_at'),
  ('strategies', 7, 'updated_at'),
  ('strategies', 8, 'thread_number'),
  ('strategies', 9, 'title'),
  ('strategies', 10, 'created_by_member_id'),
  ('strategies', 11, 'archived_at'),
  ('strategies', 12, 'archived_by_member_id'),
  ('strategies', 13, 'agent_conversation_id'),
  ('strategy_versions', 1, 'id'),
  ('strategy_versions', 2, 'strategy_id'),
  ('strategy_versions', 3, 'version_number'),
  ('strategy_versions', 4, 'parent_version_id'),
  ('strategy_versions', 5, 'source'),
  ('strategy_versions', 6, 'role_brain_version_id'),
  ('strategy_versions', 7, 'company_brain_version_id'),
  ('strategy_versions', 8, 'filters_json'),
  ('strategy_versions', 9, 'filters_display_text'),
  ('strategy_versions', 10, 'criteria_display_text'),
  ('strategy_versions', 11, 'generation_prompt'),
  ('strategy_versions', 12, 'change_reason'),
  ('strategy_versions', 13, 'readable_diff_json'),
  ('strategy_versions', 14, 'ai_run_id'),
  ('strategy_versions', 15, 'created_by_member_id'),
  ('strategy_versions', 16, 'created_at'),
  ('strategy_versions', 17, 'prompt_text'),
  ('strategy_versions', 18, 'query_plan_json'),
  ('strategy_versions', 19, 'agent_sourcing_brief_id'),
  ('strategy_criteria', 1, 'id'),
  ('strategy_criteria', 2, 'strategy_version_id'),
  ('strategy_criteria', 3, 'criterion_key'),
  ('strategy_criteria', 4, 'label'),
  ('strategy_criteria', 5, 'description'),
  ('strategy_criteria', 6, 'effect'),
  ('strategy_criteria', 7, 'weight_label'),
  ('strategy_criteria', 8, 'weight'),
  ('strategy_criteria', 9, 'ordinal'),
  ('strategy_criteria', 10, 'source_role_brain_item_key'),
  ('strategy_approvals', 1, 'id'),
  ('strategy_approvals', 2, 'strategy_version_id'),
  ('strategy_approvals', 3, 'approved_by_member_id'),
  ('strategy_approvals', 4, 'approved_at'),
  ('strategy_expansion_proposals', 1, 'id'),
  ('strategy_expansion_proposals', 2, 'role_id'),
  ('strategy_expansion_proposals', 3, 'triggering_run_id'),
  ('strategy_expansion_proposals', 4, 'base_strategy_version_id'),
  ('strategy_expansion_proposals', 5, 'ai_run_id'),
  ('strategy_expansion_proposals', 6, 'proposed_diff_json'),
  ('strategy_expansion_proposals', 7, 'explanation'),
  ('strategy_expansion_proposals', 8, 'status'),
  ('strategy_expansion_proposals', 9, 'result_strategy_version_id'),
  ('strategy_expansion_proposals', 10, 'acted_by_member_id'),
  ('strategy_expansion_proposals', 11, 'created_at'),
  ('strategy_expansion_proposals', 12, 'acted_at'),
  ('strategy_feedback_reviews', 1, 'id'),
  ('strategy_feedback_reviews', 2, 'role_id'),
  ('strategy_feedback_reviews', 3, 'after_sourcing_run_id'),
  ('strategy_feedback_reviews', 4, 'base_strategy_version_id'),
  ('strategy_feedback_reviews', 5, 'feedback_cutoff_at'),
  ('strategy_feedback_reviews', 6, 'feedback_limit'),
  ('strategy_feedback_reviews', 7, 'input_count'),
  ('strategy_feedback_reviews', 8, 'ai_run_id'),
  ('strategy_feedback_reviews', 9, 'outcome'),
  ('strategy_feedback_reviews', 10, 'readable_diff_json'),
  ('strategy_feedback_reviews', 11, 'result_strategy_version_id'),
  ('strategy_feedback_reviews', 12, 'status'),
  ('strategy_feedback_reviews', 13, 'acted_by_member_id'),
  ('strategy_feedback_reviews', 14, 'created_at'),
  ('strategy_feedback_reviews', 15, 'acted_at'),
  ('strategy_feedback_review_inputs', 1, 'strategy_feedback_review_id'),
  ('strategy_feedback_review_inputs', 2, 'ordinal'),
  ('strategy_feedback_review_inputs', 3, 'feedback_event_id'),
  ('sourcing_runs', 1, 'id'),
  ('sourcing_runs', 2, 'role_id'),
  ('sourcing_runs', 3, 'run_number'),
  ('sourcing_runs', 4, 'source'),
  ('sourcing_runs', 5, 'source_import_id'),
  ('sourcing_runs', 6, 'strategy_version_id'),
  ('sourcing_runs', 7, 'strategy_feedback_review_id'),
  ('sourcing_runs', 8, 'role_brain_version_id'),
  ('sourcing_runs', 9, 'company_brain_version_id'),
  ('sourcing_runs', 10, 'requested_batch_size'),
  ('sourcing_runs', 11, 'status'),
  ('sourcing_runs', 12, 'provider_query_json'),
  ('sourcing_runs', 13, 'provider_cursor_json'),
  ('sourcing_runs', 14, 'returned_count'),
  ('sourcing_runs', 15, 'net_new_count'),
  ('sourcing_runs', 16, 'qualified_count'),
  ('sourcing_runs', 17, 'requested_by_member_id'),
  ('sourcing_runs', 18, 'started_at'),
  ('sourcing_runs', 19, 'completed_at'),
  ('sourcing_runs', 20, 'created_at'),
  ('sourcing_runs', 21, 'failure_code'),
  ('sourcing_runs', 22, 'failure_detail'),
  ('sourcing_runs', 23, 'credits_used_milli'),
  ('sourcing_runs', 24, 'job_run_id'),
  ('sourcing_runs', 25, 'correlation_id'),
  ('sourcing_runs', 26, 'requested_match_count'),
  ('sourcing_runs', 27, 'page_size'),
  ('sourcing_runs', 28, 'scanned_count'),
  ('sourcing_runs', 29, 'match_count'),
  ('sourcing_runs', 30, 'near_miss_count'),
  ('sourcing_runs', 31, 'hidden_count'),
  ('sourcing_runs', 32, 'pool_total_count'),
  ('sourcing_runs', 33, 'credit_cap_milli'),
  ('sourcing_runs', 34, 'stop_reason'),
  ('sourcing_runs', 35, 'company_credits_used_milli'),
  ('sourcing_runs', 36, 'parent_run_id'),
  ('sourcing_runs', 37, 'lineage_kind'),
  ('sourcing_runs', 38, 'lineage_root_run_id'),
  ('sourcing_runs', 39, 'pool_as_of_date'),
  ('sourcing_runs', 40, 'carried_result_count'),
  ('sourcing_runs', 41, 'carried_requirement_pass_counts_json'),
  ('sourcing_runs', 42, 'strategy_id'),
  ('sourcing_runs', 43, 'label_samples_drawn_at'),
  ('sourcing_runs', 44, 'cost_micro_usd'),
  ('sourcing_runs', 45, 'cost_cap_micro_usd'),
  ('sourcing_runs', 46, 'query_variant_cap'),
  ('sourcing_runs', 47, 'compensation_policy_json'),
  ('sourcing_run_results', 1, 'id'),
  ('sourcing_run_results', 2, 'sourcing_run_id'),
  ('sourcing_run_results', 3, 'role_id'),
  ('sourcing_run_results', 4, 'strategy_version_id'),
  ('sourcing_run_results', 5, 'person_id'),
  ('sourcing_run_results', 6, 'candidacy_id'),
  ('sourcing_run_results', 7, 'profile_snapshot_id'),
  ('sourcing_run_results', 8, 'provider_rank'),
  ('sourcing_run_results', 9, 'is_net_new'),
  ('sourcing_run_results', 10, 'eligibility'),
  ('sourcing_run_results', 11, 'exclusion_reason'),
  ('sourcing_run_results', 12, 'review_disposition'),
  ('sourcing_run_results', 13, 'contact_safety_check_id'),
  ('sourcing_run_results', 14, 'created_at'),
  ('sourcing_run_results', 15, 'reviewed_at'),
  ('sourcing_run_results', 16, 'match_score'),
  ('sourcing_run_results', 17, 'match_rank'),
  ('sourcing_run_results', 18, 'signal_scores_json'),
  ('sourcing_run_results', 19, 'band'),
  ('sourcing_run_results', 20, 'carried_from_result_id'),
  ('sourcing_run_results', 21, 'code_checklist_evidence_json'),
  ('sourcing_run_results', 22, 'hidden_judgement_evidence_json'),
  ('candidate_evaluations', 1, 'id'),
  ('candidate_evaluations', 2, 'sourcing_run_result_id'),
  ('candidate_evaluations', 3, 'role_id'),
  ('candidate_evaluations', 4, 'person_id'),
  ('candidate_evaluations', 5, 'candidacy_id'),
  ('candidate_evaluations', 6, 'strategy_version_id'),
  ('candidate_evaluations', 7, 'profile_snapshot_id'),
  ('candidate_evaluations', 8, 'ai_run_id'),
  ('candidate_evaluations', 9, 'score'),
  ('candidate_evaluations', 10, 'tier'),
  ('candidate_evaluations', 11, 'ranking_reason'),
  ('candidate_evaluations', 12, 'thresholds_version'),
  ('candidate_evaluations', 13, 'created_at'),
  ('candidate_evaluations', 14, 'evaluation_kind'),
  ('candidate_evaluations', 15, 'checklist_evidence_json'),
  ('criterion_evaluations', 1, 'id'),
  ('criterion_evaluations', 2, 'candidate_evaluation_id'),
  ('criterion_evaluations', 3, 'strategy_criterion_id'),
  ('criterion_evaluations', 4, 'strategy_version_id'),
  ('criterion_evaluations', 5, 'outcome'),
  ('criterion_evaluations', 6, 'score_contribution'),
  ('criterion_evaluations', 7, 'explanation'),
  ('criterion_evaluations', 8, 'evidence_json'),
  ('criterion_evaluations', 9, 'created_at');

select ok(
  (
    select pg_catalog.bool_and(
      exists(
        select 1
        from information_schema.columns actual
        where actual.table_schema = 'app'
          and actual.table_name = expected.table_name
          and actual.column_name = expected.column_name
          and actual.ordinal_position = expected.ordinal
      )
    )
    from restored_v1_shell_columns expected
  ),
  'every checked restored shell column keeps its exact baseline name and position'
);

select ok(
  not exists(
    select 1
    from information_schema.columns actual
    inner join (
      select table_name, pg_catalog.max(ordinal) as expected_count
      from restored_v1_shell_columns
      group by table_name
    ) expected on expected.table_name = actual.table_name
    where actual.table_schema = 'app'
      and (
        select pg_catalog.count(*)
        from information_schema.columns other
        where other.table_schema = 'app' and other.table_name = actual.table_name
      ) <> expected.expected_count
  ),
  'every checked restored shell table has exactly its accepted column count'
);

create temporary table dropped_v1_functions (
  name text primary key
) on commit drop;

insert into dropped_v1_functions (name)
select distinct pg_catalog.split_part(qualified.value, '.', 2)
from pg_catalog.unnest(array[
  'private.lock_sourcing_endpoint_permit',
  'private.release_sourcing_endpoint_permit',
  'private.guard_sourcing_provider_attempt',
  'private.current_strategy_capability_context',
  'private.sourcing_run_capability_is_current',
  'private.sourcing_search_admission_proof_v2_is_valid',
  'private.reserve_sourcing_search_attempt',
  'private.mark_sourcing_search_attempt_calling',
  'private.employer_facts_admission_proof'
]) qualified(value);

select ok(
  not exists(
    select 1
    from dropped_v1_functions expected
    inner join pg_catalog.pg_proc procedure_row
      on procedure_row.proname = expected.name
    inner join pg_catalog.pg_namespace namespace
      on namespace.oid = procedure_row.pronamespace
    where namespace.nspname = 'private'
  ),
  'no named dropped Strategy or Sourcing helper function exists in private'
);

-- The wrapped Create Role functions are restored under their original names
-- rather than dropped; each restored name resolves to exactly one function
-- and its body no longer mentions a Strategy table (checked with every other
-- private function body below), so this only confirms the name is singular
-- and callable again.
select ok(
  (select pg_catalog.count(*) from pg_catalog.pg_proc procedure_row
    inner join pg_catalog.pg_namespace namespace on namespace.oid = procedure_row.pronamespace
    where namespace.nspname = 'private' and procedure_row.proname = 'create_role_draft_core') = 1
    and (select pg_catalog.count(*) from pg_catalog.pg_proc procedure_row
    inner join pg_catalog.pg_namespace namespace on namespace.oid = procedure_row.pronamespace
    where namespace.nspname = 'private'
      and procedure_row.proname = 'create_role_draft_with_company_and_job_description') = 1,
  'each restored Create Role function resolves to exactly one private function again'
);

-- No surviving private function body still names a dropped table family, a
-- dropped column family, or a dropped function it could call.
select ok(
  not exists(
    select 1
    from pg_catalog.pg_proc procedure_row
    inner join pg_catalog.pg_namespace namespace
      on namespace.oid = procedure_row.pronamespace
    cross join lateral (
      select pg_catalog.pg_get_functiondef(procedure_row.oid) as definition
    ) body
    cross join lateral (
      select pg_catalog.unnest(array[
        'app.sourcing_batch_runtime_policy', 'app.sourcing_endpoint_call_gates',
        'app.sourcing_enrichment_', 'app.sourcing_evaluation_',
        'app.sourcing_provider_attempts', 'app.sourcing_run_completion_revisions',
        'app.sourcing_run_continuations', 'app.sourcing_run_jobs',
        'app.sourcing_run_retry_', 'app.sourcing_run_route_',
        'app.sourcing_run_terminal_actions', 'app.sourcing_scoring_cost_policies',
        'app.sourcing_search_', 'app.sourcing_signal_probes',
        'app.sourcing_strategy_ai_invocation_policies',
        'app.strategy_agent_turns', 'app.strategy_ai_submission_',
        'app.strategy_change_proposals', 'app.strategy_content_sources',
        'app.strategy_conversations', 'app.strategy_criterion_evidence_profiles',
        'app.strategy_generation_', 'app.strategy_indexed_value_',
        'app.strategy_message_sources', 'app.strategy_messages',
        'app.strategy_pool_probes', 'app.candidate_signal_',
        'app.candidate_import_', 'app.employer_fact', 'app.company_events'
      ]) as needle
    ) forbidden
    where namespace.nspname = 'private'
      and pg_catalog.strpos(body.definition, forbidden.needle) > 0
  ),
  'no private function body mentions a dropped Strategy or Sourcing table family'
);

select ok(
  not exists(
    select 1
    from pg_catalog.pg_proc procedure_row
    inner join pg_catalog.pg_namespace namespace
      on namespace.oid = procedure_row.pronamespace
    cross join lateral (
      select pg_catalog.pg_get_functiondef(procedure_row.oid) as definition
    ) body
    cross join dropped_v1_functions dropped
    where namespace.nspname = 'private'
      and pg_catalog.strpos(body.definition, dropped.name || '(') > 0
  ),
  'no private function body still calls a dropped Strategy or Sourcing function'
);

select * from finish();
rollback;
