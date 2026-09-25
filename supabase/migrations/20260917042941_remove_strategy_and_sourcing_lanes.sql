begin;

set local lock_timeout = '5s';
set local statement_timeout = '30s';

set role provena_migrator;
set search_path = '';

insert into app.schema_revisions(revision, minimum_runtime_revision, release_sha)
values ('20260917042941', '20260917042941', null);

-- This migration removes the entire autonomous Strategy (A4) and Sourcing (A5)
-- engine: retrieval-route compilation, candidate scoring, provider Search
-- execution, candidate import, and their supporting AI-drafting lanes
-- (Strategy expansion, Strategy feedback review, Strategy agent chat). It
-- leaves the database as if the lane migrations listed in the deletion
-- inventory had never run, while every kept migration's effect remains. Role
-- Brain, Company Brain, the Outreach/Sending lane, Contact Enrichment, and the
-- Candidacy pipeline schema are untouched. The product owner is restarting
-- Strategy/Sourcing from a chat-driven design; this migration only deletes.

-- ---------------------------------------------------------------------------
-- Step 1: withdraw the lane guards and detach kept-table pointers before the
-- lane-owned and baseline-shell tables are dropped below. Shared-table rows
-- are deleted only after those referencing tables are gone.
-- ---------------------------------------------------------------------------

drop trigger if exists job_runs_protect_sourcing_identity on app.job_runs;
drop trigger if exists job_runs_strategy_generation_guarded on app.job_runs;
drop trigger if exists strategy_agent_job_runs_aggregate_valid on app.job_runs;
drop trigger if exists strategy_generation_job_runs_aggregate_valid on app.job_runs;
drop trigger if exists ai_runs_strategy_generation_cost on app.ai_runs;
drop trigger if exists ai_runs_sourcing_strategy_cost on app.ai_runs;
drop trigger if exists strategy_agent_ai_runs_provenance_valid on app.ai_runs;
drop trigger if exists strategy_ai_runs_provenance_valid on app.ai_runs;
drop trigger if exists strategy_ai_run_sources_immutable on app.ai_run_sources;
drop trigger if exists strategy_agent_ai_run_sources_provenance_valid on app.ai_run_sources;
drop trigger if exists strategy_ai_run_sources_provenance_valid on app.ai_run_sources;
drop trigger if exists ai_run_sources_immutable on app.ai_run_sources;
drop trigger if exists strategy_feedback_reviews_invalidate_on_feedback on app.feedback_events;
drop trigger if exists feedback_events_strategy_edit_v1_validate on app.feedback_events;
drop trigger if exists feedback_events_strategy_agent_aggregate_valid on app.feedback_events;
drop trigger if exists feedback_events_immutable on app.feedback_events;
drop trigger if exists outbox_events_protect_sourcing_identity on app.outbox_events;
drop trigger if exists candidacies_terminal_sourcing_projection_fence on app.candidacies;
drop trigger if exists idempotency_records_strategy_terminal on app.idempotency_records;
drop trigger if exists idempotency_records_sourcing_terminal on app.idempotency_records;
drop trigger if exists imports_candidate_run_link_check on app.imports;
drop trigger if exists roles_ensure_strategy_root on app.roles;

update app.candidacies set latest_evaluation_id = null
where latest_evaluation_id is not null;

-- ---------------------------------------------------------------------------
-- Step 2: drop every table and function a lane migration created (the eleven
-- baseline shells and the shared probe migration's kept objects are excluded
-- here and handled in steps 3 and 6).
-- ---------------------------------------------------------------------------

drop table if exists app.candidate_import_jobs cascade;
drop table if exists app.candidate_import_lookup_receipts cascade;
drop table if exists app.candidate_import_profile_references cascade;
drop table if exists app.candidate_import_row_revisions cascade;
drop table if exists app.candidate_signal_evaluations cascade;
drop table if exists app.candidate_signal_policies cascade;
drop table if exists app.company_events cascade;
drop table if exists app.employer_fact_requests cascade;
drop table if exists app.employer_facts cascade;
drop table if exists app.person_identity_subjects cascade;
drop table if exists app.sourcing_batch_runtime_policy cascade;
drop table if exists app.sourcing_endpoint_call_gates cascade;
drop table if exists app.sourcing_enrichment_authorizations cascade;
drop table if exists app.sourcing_enrichment_policies cascade;
drop table if exists app.sourcing_enrichment_work_items cascade;
drop table if exists app.sourcing_evaluation_attempts cascade;
drop table if exists app.sourcing_evaluation_call_permits cascade;
drop table if exists app.sourcing_evaluation_replacement_authorizations cascade;
drop table if exists app.sourcing_evaluation_work_items cascade;
drop table if exists app.sourcing_provider_attempts cascade;
drop table if exists app.sourcing_run_completion_revisions cascade;
drop table if exists app.sourcing_run_continuations cascade;
drop table if exists app.sourcing_run_jobs cascade;
drop table if exists app.sourcing_run_retry_authorizations cascade;
drop table if exists app.sourcing_run_retry_items cascade;
drop table if exists app.sourcing_run_route_allocations cascade;
drop table if exists app.sourcing_run_route_cohorts cascade;
drop table if exists app.sourcing_run_route_policies cascade;
drop table if exists app.sourcing_run_routes cascade;
drop table if exists app.sourcing_run_terminal_actions cascade;
drop table if exists app.sourcing_scoring_cost_policies cascade;
drop table if exists app.sourcing_search_profile_references cascade;
drop table if exists app.sourcing_search_quarantines cascade;
drop table if exists app.sourcing_search_receipt_rows cascade;
drop table if exists app.sourcing_search_receipts cascade;
drop table if exists app.sourcing_search_replacement_authorizations cascade;
drop table if exists app.sourcing_search_settlements cascade;
drop table if exists app.sourcing_signal_probes cascade;
drop table if exists app.sourcing_strategy_ai_invocation_policies cascade;
drop table if exists app.strategy_agent_turns cascade;
drop table if exists app.strategy_ai_submission_buckets cascade;
drop table if exists app.strategy_ai_submission_policies cascade;
drop table if exists app.strategy_change_proposals cascade;
drop table if exists app.strategy_content_sources cascade;
drop table if exists app.strategy_conversations cascade;
drop table if exists app.strategy_criterion_evidence_profiles cascade;
drop table if exists app.strategy_generation_attempt_refusals cascade;
drop table if exists app.strategy_generation_candidates cascade;
drop table if exists app.strategy_generation_jobs cascade;
drop table if exists app.strategy_generation_refinement_advances cascade;
drop table if exists app.strategy_generation_route_pools cascade;
drop table if exists app.strategy_indexed_value_attempts cascade;
drop table if exists app.strategy_indexed_value_checks cascade;
drop table if exists app.strategy_message_sources cascade;
drop table if exists app.strategy_messages cascade;
drop table if exists app.strategy_pool_probes cascade;

drop function if exists private.a5_22_patch_function cascade;
drop function if exists private.a5_22_prompt_patch_function cascade;
drop function if exists private.a5_22_refinement_patch_function cascade;
drop function if exists private.a5_23_patch_function cascade;
drop function if exists private.a5_24_patch_function cascade;
drop function if exists private.accept_strategy_feedback_review cascade;
drop function if exists private.acknowledge_sourcing_evaluation_delivery cascade;
drop function if exists private.acquire_sourcing_evaluation_permit cascade;
drop function if exists private.activate_role_for_sourcing cascade;
drop function if exists private.admit_candidate_import_lookup cascade;
drop function if exists private.admit_company_cohort_call cascade;
drop function if exists private.admit_company_cohort_person_probe(p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid, p_correlation_id uuid) cascade;
drop function if exists private.admit_company_cohort_person_probe(p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid, p_correlation_id uuid, p_scope text) cascade;
drop function if exists private.admit_employer_fact_call cascade;
drop function if exists private.admit_sourcing_enrichment_call cascade;
drop function if exists private.admit_sourcing_signal_probe_call cascade;
drop function if exists private.admit_strategy_candidate_pool_probe cascade;
drop function if exists private.admit_strategy_indexed_preflight cascade;
drop function if exists private.admit_strategy_pool_probe cascade;
drop function if exists private.advance_strategy_generation_refinement cascade;
drop function if exists private.allocate_sourcing_route_limits(p_batch_size integer, p_shares integer[]) cascade;
drop function if exists private.allocate_sourcing_route_limits(p_batch_size integer, p_shares integer[], p_maximums integer[]) cascade;
drop function if exists private.allocate_sourcing_route_limits(p_batch_size integer, p_shares integer[], p_maximums integer[], p_minimum_limit integer) cascade;
drop function if exists private.allocate_sourcing_run_routes cascade;
drop function if exists private.approve_strategy cascade;
drop function if exists private.authorize_candidate_import_object cascade;
drop function if exists private.authorize_sourcing_evaluation_replacement cascade;
drop function if exists private.authorize_sourcing_search_replacement cascade;
drop function if exists private.cancel_sourcing_run cascade;
drop function if exists private.candidate_import_normalized_row_valid cascade;
drop function if exists private.candidate_import_selected_profile cascade;
drop function if exists private.candidate_signal_company_ids cascade;
drop function if exists private.candidate_signal_company_names cascade;
drop function if exists private.candidate_signal_coverage_bp cascade;
drop function if exists private.candidate_signal_flag_keys cascade;
drop function if exists private.candidate_signal_inputs_json_is_valid cascade;
drop function if exists private.candidate_signal_json_integer cascade;
drop function if exists private.candidate_signal_policy_content_is_valid cascade;
drop function if exists private.candidate_signal_profile cascade;
drop function if exists private.candidate_signal_provider_person_id cascade;
drop function if exists private.candidate_signal_receptivity_score cascade;
drop function if exists private.candidate_signal_retrieval_flag cascade;
drop function if exists private.candidate_signals_json_is_valid cascade;
drop function if exists private.claim_sourcing_candidate_evaluation(p_work_item_id uuid, p_expected_generation bigint, p_correlation_id uuid, p_claim_token uuid, p_lease_seconds integer, p_input_manifest jsonb, p_input_manifest_checksum text, p_estimated_input_tokens integer) cascade;
drop function if exists private.claim_sourcing_candidate_evaluation(p_work_item_id uuid, p_expected_generation bigint, p_expected_delivery_ordinal bigint, p_correlation_id uuid, p_claim_token uuid, p_lease_seconds integer, p_input_manifest jsonb, p_input_manifest_checksum text, p_estimated_input_tokens integer) cascade;
drop function if exists private.claim_strategy_agent_turn cascade;
drop function if exists private.claim_strategy_expansion cascade;
drop function if exists private.claim_strategy_feedback_review cascade;
drop function if exists private.claim_strategy_generation cascade;
drop function if exists private.classify_strategy_criterion_evidence cascade;
drop function if exists private.classify_strategy_criterion_evidence_v2 cascade;
drop function if exists private.classify_strategy_criterion_evidence_v3 cascade;
drop function if exists private.classify_strategy_criterion_evidence_v4 cascade;
drop function if exists private.close_sourcing_run_with_failures cascade;
drop function if exists private.commit_candidate_import cascade;
drop function if exists private.company_cohort_past_role_filter cascade;
drop function if exists private.company_cohort_person_condition cascade;
drop function if exists private.company_cohort_person_template cascade;
drop function if exists private.company_cohort_search_request_is_valid cascade;
drop function if exists private.compile_company_cohort_search_request cascade;
drop function if exists private.complete_strategy_agent_turn cascade;
drop function if exists private.complete_strategy_generation cascade;
drop function if exists private.confirm_recent_contact_override cascade;
drop function if exists private.confirm_strategy_change_proposal cascade;
drop function if exists private.confirm_strategy_compatibility_review cascade;
drop function if exists private.confirm_strategy_expansion cascade;
drop function if exists private.correct_pending_stage_2_scoring_reservations cascade;
drop function if exists private.current_strategy_capability_context cascade;
drop function if exists private.dead_letter_strategy_agent_turn cascade;
drop function if exists private.dead_letter_strategy_expansion cascade;
drop function if exists private.dead_letter_strategy_feedback_review cascade;
drop function if exists private.dead_letter_strategy_generation cascade;
drop function if exists private.derive_sourcing_run_routes cascade;
drop function if exists private.derive_sourcing_run_routes_from_filters(p_filters jsonb, p_request jsonb, p_requested_batch_size integer, p_as_of_date date, p_api_version text, p_compiler_id text, p_mapping_contract_id text) cascade;
drop function if exists private.derive_sourcing_run_routes_from_filters(p_filters jsonb, p_request jsonb, p_requested_batch_size integer, p_as_of_date date, p_api_version text, p_compiler_id text, p_mapping_contract_id text, p_minimum_route_limit integer) cascade;
drop function if exists private.derive_sourcing_run_routes_with_minimum cascade;
drop function if exists private.distribute_released_route_rows cascade;
drop function if exists private.edit_strategy cascade;
drop function if exists private.employer_fact_company_id cascade;
drop function if exists private.employer_fact_date cascade;
drop function if exists private.employer_fact_funding_rounds_are_valid cascade;
drop function if exists private.employer_fact_integer cascade;
drop function if exists private.employer_fact_news_titles_are_valid cascade;
drop function if exists private.employer_fact_observation_is_valid cascade;
drop function if exists private.employer_fact_request_counts cascade;
drop function if exists private.employer_fact_text cascade;
drop function if exists private.employer_fact_token cascade;
drop function if exists private.employer_facts_admission_proof cascade;
drop function if exists private.enforce_candidate_import_run_link cascade;
drop function if exists private.ensure_role_strategy_root cascade;
drop function if exists private.fail_sourcing_candidate_evaluation_input_too_large cascade;
drop function if exists private.fail_strategy_agent_completion_validation cascade;
drop function if exists private.fail_strategy_agent_turn cascade;
drop function if exists private.fail_strategy_generation(p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_error_code text, p_retryable boolean, p_input_token_count integer, p_output_token_count integer, p_usage_measurement_status text, p_provider_response_id text) cascade;
drop function if exists private.fail_strategy_generation(p_job_id uuid, p_ai_run_id uuid, p_claim_token uuid, p_error_code text, p_retryable boolean, p_input_token_count integer, p_output_token_count integer, p_usage_measurement_status text, p_provider_response_id text, p_validation_error_code text) cascade;
drop function if exists private.fail_strategy_generation_after_refusals cascade;
drop function if exists private.fence_terminal_sourcing_evaluation_projection cascade;
drop function if exists private.find_recent_sourcing_contact cascade;
drop function if exists private.finish_sourcing_dev_platform_item cascade;
drop function if exists private.finish_sourcing_run_route_retrieval cascade;
drop function if exists private.freeze_sourcing_run_routes cascade;
drop function if exists private.guard_candidate_import_history cascade;
drop function if exists private.guard_sourcing_evaluation_attempt_reservation cascade;
drop function if exists private.guard_sourcing_evaluation_stage cascade;
drop function if exists private.guard_sourcing_strategy_ai_cost cascade;
drop function if exists private.guard_strategy_generation_attempt_refusal cascade;
drop function if exists private.guard_strategy_generation_candidate cascade;
drop function if exists private.guard_strategy_generation_refinement_advance cascade;
drop function if exists private.guard_strategy_generation_route_pool cascade;
drop function if exists private.guard_strategy_pool_probe cascade;
drop function if exists private.heartbeat_strategy_agent_turn cascade;
drop function if exists private.heartbeat_strategy_generation cascade;
drop function if exists private.import_company_events cascade;
drop function if exists private.ingest_company_events cascade;
drop function if exists private.ingest_sourcing_search_receipt_chunk(p_sourcing_run_id uuid, p_expected_generation bigint, p_maximum_rows integer, p_correlation_id uuid) cascade;
drop function if exists private.ingest_sourcing_search_receipt_chunk(p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_maximum_rows integer, p_correlation_id uuid) cascade;
drop function if exists private.initialize_sourcing_run_scoring_budget cascade;
drop function if exists private.insert_company_events cascade;
drop function if exists private.insert_refused_company_cohort cascade;
drop function if exists private.insert_sourcing_enriched_snapshot cascade;
drop function if exists private.insert_sourcing_run_completion_revision cascade;
drop function if exists private.invalidate_strategy_feedback_reviews_on_completion cascade;
drop function if exists private.invalidate_strategy_feedback_reviews_on_feedback cascade;
drop function if exists private.list_sourcing_run_employers cascade;
drop function if exists private.load_approved_strategy_for_sourcing cascade;
drop function if exists private.load_candidate_import_work_page cascade;
drop function if exists private.load_candidate_import_workspace cascade;
drop function if exists private.load_candidate_signal_inputs cascade;
drop function if exists private.load_company_events cascade;
drop function if exists private.load_role_strategy_conversation cascade;
drop function if exists private.load_role_strategy_workspace cascade;
drop function if exists private.load_sourcing_candidate_evaluation cascade;
drop function if exists private.load_sourcing_candidate_evaluation_attempt_state cascade;
drop function if exists private.load_sourcing_candidate_evaluation_input(p_work_item_id uuid, p_expected_generation bigint, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_candidate_evaluation_input(p_work_item_id uuid, p_expected_generation bigint, p_expected_delivery_ordinal bigint, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_evaluation_delivery_page cascade;
drop function if exists private.load_sourcing_evaluation_work_admission(p_work_item_id uuid, p_expected_generation bigint, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_evaluation_work_admission(p_work_item_id uuid, p_expected_generation bigint, p_expected_delivery_ordinal bigint, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_run_employer_facts_summary cascade;
drop function if exists private.load_sourcing_run_hard_exclusions cascade;
drop function if exists private.load_sourcing_run_history cascade;
drop function if exists private.load_sourcing_run_preparation cascade;
drop function if exists private.load_sourcing_run_progress cascade;
drop function if exists private.load_sourcing_run_results_page cascade;
drop function if exists private.load_sourcing_run_retry_quote cascade;
drop function if exists private.load_sourcing_run_route_plan cascade;
drop function if exists private.load_sourcing_run_routes cascade;
drop function if exists private.load_sourcing_run_summary cascade;
drop function if exists private.load_sourcing_search_receipt(p_sourcing_run_id uuid, p_expected_generation bigint, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_search_receipt(p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_correlation_id uuid) cascade;
drop function if exists private.load_sourcing_surface_snapshot cascade;
drop function if exists private.load_strategy_agent_input cascade;
drop function if exists private.load_strategy_candidate_pool_evidence cascade;
drop function if exists private.load_strategy_compatibility_review_base cascade;
drop function if exists private.load_strategy_execution_readiness cascade;
drop function if exists private.load_strategy_expansion_workspace cascade;
drop function if exists private.load_strategy_feedback_review_workspace cascade;
drop function if exists private.load_strategy_generation_candidate cascade;
drop function if exists private.load_strategy_generation_input cascade;
drop function if exists private.load_strategy_generation_refinement cascade;
drop function if exists private.load_strategy_indexed_checks cascade;
drop function if exists private.load_strategy_location_rule_coverage cascade;
drop function if exists private.load_strategy_pool_probe_basis cascade;
drop function if exists private.lock_current_approved_strategy_for_sourcing cascade;
drop function if exists private.lock_person_identity_subjects cascade;
drop function if exists private.mark_sourcing_candidate_evaluation_calling cascade;
drop function if exists private.mark_sourcing_evaluation_delivery_failed cascade;
drop function if exists private.mark_sourcing_search_attempt_calling(p_attempt_id uuid, p_job_run_id uuid, p_sourcing_run_id uuid, p_expected_generation bigint, p_claim_token uuid, p_permit_id uuid, p_correlation_id uuid) cascade;
drop function if exists private.mark_sourcing_search_attempt_calling(p_attempt_id uuid, p_job_run_id uuid, p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid, p_permit_id uuid, p_correlation_id uuid) cascade;
drop function if exists private.normalize_strategy_reason cascade;
drop function if exists private.normalize_strategy_v2_metadata cascade;
drop function if exists private.pin_strategy_capability_context cascade;
drop function if exists private.pin_strategy_criterion_evidence_profiles cascade;
drop function if exists private.prepare_sourcing_evaluation_delivery cascade;
drop function if exists private.prepare_sourcing_evaluation_work cascade;
drop function if exists private.price_strategy_generation_ai_run cascade;
drop function if exists private.pro_180_patch_function cascade;
drop function if exists private.pro_184_patch_function cascade;
drop function if exists private.pro_203_patch_function cascade;
drop function if exists private.pro_203_refusal_patch_function cascade;
drop function if exists private.pro_207_provenance_patch_function cascade;
drop function if exists private.pro_210_replace cascade;
drop function if exists private.pro_211_patch_function cascade;
drop function if exists private.pro_216_patch_function cascade;
drop function if exists private.pro_217_patch_function cascade;
drop function if exists private.protect_candidate_signal_policy cascade;
drop function if exists private.protect_sourcing_enrichment_policy cascade;
drop function if exists private.protect_sourcing_enrichment_work_item cascade;
drop function if exists private.protect_sourcing_evaluation_attempt cascade;
drop function if exists private.protect_sourcing_evaluation_work cascade;
drop function if exists private.protect_sourcing_run_inputs cascade;
drop function if exists private.protect_sourcing_run_job cascade;
drop function if exists private.protect_sourcing_run_job_run cascade;
drop function if exists private.protect_sourcing_run_outbox cascade;
drop function if exists private.protect_sourcing_run_route_allocations cascade;
drop function if exists private.protect_sourcing_run_route_cohorts cascade;
drop function if exists private.protect_sourcing_run_route_policy cascade;
drop function if exists private.protect_sourcing_run_routes cascade;
drop function if exists private.protect_sourcing_scoring_cost_policy cascade;
drop function if exists private.protect_sourcing_search_history cascade;
drop function if exists private.protect_sourcing_search_receipt_row_retrieval_fit cascade;
drop function if exists private.protect_strategy_agent_turn cascade;
drop function if exists private.protect_strategy_ai_run_source cascade;
drop function if exists private.protect_strategy_capability_context cascade;
drop function if exists private.protect_strategy_change_proposal cascade;
drop function if exists private.protect_strategy_generation_job cascade;
drop function if exists private.protect_strategy_generation_job_run cascade;
drop function if exists private.protect_strategy_root cascade;
drop function if exists private.protect_strategy_submission_bucket cascade;
drop function if exists private.protect_strategy_submission_policy cascade;
drop function if exists private.reconcile_sourcing_run cascade;
drop function if exists private.reconstruct_strategy_agent_input cascade;
drop function if exists private.record_strategy_generation_candidate cascade;
drop function if exists private.record_strategy_generation_route_pools cascade;
drop function if exists private.recover_sourcing_employer_facts cascade;
drop function if exists private.recover_sourcing_enrichment_work cascade;
drop function if exists private.recover_sourcing_work cascade;
drop function if exists private.recover_strategy_agent_work cascade;
drop function if exists private.recover_strategy_work cascade;
drop function if exists private.refuse_company_cohort_route cascade;
drop function if exists private.register_candidate_import_workflow cascade;
drop function if exists private.register_employer_fact_requests cascade;
drop function if exists private.register_sourcing_enrichment_work cascade;
drop function if exists private.register_sourcing_evaluation_work cascade;
drop function if exists private.register_sourcing_run_workflow cascade;
drop function if exists private.register_sourcing_run_workflow_v2 cascade;
drop function if exists private.register_sourcing_signal_probes cascade;
drop function if exists private.register_sourcing_stage_2_evaluation cascade;
drop function if exists private.register_strategy_workflow_run cascade;
drop function if exists private.reject_strategy_change_proposal cascade;
drop function if exists private.reject_strategy_expansion cascade;
drop function if exists private.reject_strategy_feedback_review cascade;
drop function if exists private.release_employer_fact_calling_attempt cascade;
drop function if exists private.release_sourcing_enrichment_calling_attempt cascade;
drop function if exists private.release_sourcing_evaluation_permit cascade;
drop function if exists private.release_sourcing_evaluation_permit_after_settlement cascade;
drop function if exists private.release_sourcing_signal_probe_calling_attempt cascade;
drop function if exists private.render_strategy_company_cohort_route_v3 cascade;
drop function if exists private.render_strategy_criteria_v1 cascade;
drop function if exists private.render_strategy_filter_group cascade;
drop function if exists private.render_strategy_filter_leaf cascade;
drop function if exists private.render_strategy_filters_v1 cascade;
drop function if exists private.reopen_sourcing_run_for_enrichment cascade;
drop function if exists private.repair_candidate_import_row cascade;
drop function if exists private.request_automatic_sourcing_enrichment cascade;
drop function if exists private.request_candidate_enrichment cascade;
drop function if exists private.request_sourcing_run cascade;
drop function if exists private.request_sourcing_run_enrichment cascade;
drop function if exists private.request_strategy_expansion cascade;
drop function if exists private.request_strategy_expansion_v2 cascade;
drop function if exists private.request_strategy_feedback_review cascade;
drop function if exists private.request_strategy_generation cascade;
drop function if exists private.reserve_sourcing_evaluation_delivery cascade;
drop function if exists private.reserve_sourcing_search_attempt(p_sourcing_run_id uuid, p_expected_generation bigint, p_correlation_id uuid) cascade;
drop function if exists private.reserve_sourcing_search_attempt(p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_correlation_id uuid) cascade;
drop function if exists private.reserve_sourcing_strategy_ai_call cascade;
drop function if exists private.retry_sourcing_run_missing cascade;
drop function if exists private.retry_strategy_agent_turn cascade;
drop function if exists private.retry_strategy_generation cascade;
drop function if exists private.role_marks_engineering cascade;
drop function if exists private.select_sourcing_enrichment_candidates cascade;
drop function if exists private.set_strategy_expansion_completion_trigger cascade;
drop function if exists private.settle_candidate_import_row cascade;
drop function if exists private.settle_candidate_signal_evaluations cascade;
drop function if exists private.settle_company_cohort_call cascade;
drop function if exists private.settle_employer_fact_call cascade;
drop function if exists private.settle_sourcing_candidate_evaluation(p_attempt_id uuid, p_claim_token uuid, p_outcome text, p_usage jsonb, p_provider_response_id text, p_evaluation jsonb, p_error_code text, p_error_detail text) cascade;
drop function if exists private.settle_sourcing_candidate_evaluation(p_attempt_id uuid, p_claim_token uuid, p_outcome text, p_usage jsonb, p_provider_response_id text, p_evaluation jsonb, p_error_code text, p_error_detail text, p_failure_sub_code text, p_provider_retry_count smallint, p_retried_failure_sub_code text) cascade;
drop function if exists private.settle_sourcing_candidate_evaluation_a508(p_attempt_id uuid, p_claim_token uuid, p_outcome text, p_usage jsonb, p_provider_response_id text, p_evaluation jsonb, p_error_code text, p_error_detail text) cascade;
drop function if exists private.settle_sourcing_candidate_evaluation_a508(p_attempt_id uuid, p_claim_token uuid, p_outcome text, p_usage jsonb, p_provider_response_id text, p_evaluation jsonb, p_error_code text, p_error_detail text, p_failure_sub_code text, p_provider_retry_count smallint, p_retried_failure_sub_code text) cascade;
drop function if exists private.settle_sourcing_enrichment_call cascade;
drop function if exists private.settle_sourcing_run_route_retrieval cascade;
drop function if exists private.settle_sourcing_search_attempt(p_attempt_id uuid, p_job_run_id uuid, p_sourcing_run_id uuid, p_expected_generation bigint, p_claim_token uuid, p_permit_id uuid, p_correlation_id uuid, p_result jsonb) cascade;
drop function if exists private.settle_sourcing_search_attempt(p_attempt_id uuid, p_job_run_id uuid, p_sourcing_run_id uuid, p_expected_generation bigint, p_route_ordinal integer, p_claim_token uuid, p_permit_id uuid, p_correlation_id uuid, p_result jsonb) cascade;
drop function if exists private.settle_sourcing_signal_probe_call cascade;
drop function if exists private.settle_strategy_expansion cascade;
drop function if exists private.settle_strategy_feedback_review cascade;
drop function if exists private.settle_strategy_indexed_preflight cascade;
drop function if exists private.settle_strategy_pool_probe cascade;
drop function if exists private.skip_sourcing_enrichment_work cascade;
drop function if exists private.sourcing_candidate_evaluation_v1_validation cascade;
drop function if exists private.sourcing_candidate_evaluation_v2_validation cascade;
drop function if exists private.sourcing_derived_tenure_evidence cascade;
drop function if exists private.sourcing_description_exceeds_one_sentence cascade;
drop function if exists private.sourcing_dev_platform_evidence_valid cascade;
drop function if exists private.sourcing_enriched_profile_is_thin cascade;
drop function if exists private.sourcing_enrichment_counts cascade;
drop function if exists private.sourcing_enrichment_policy_checksum cascade;
drop function if exists private.sourcing_enrichment_rank_value cascade;
drop function if exists private.sourcing_enrichment_request_context cascade;
drop function if exists private.sourcing_evaluation_retrieval_json cascade;
drop function if exists private.sourcing_exclusion_urls cascade;
drop function if exists private.sourcing_feedback_readiness cascade;
drop function if exists private.sourcing_indexed_checks_v1_is_valid cascade;
drop function if exists private.sourcing_partial_date_bounds cascade;
drop function if exists private.sourcing_partial_date_month_span cascade;
drop function if exists private.sourcing_professional_evidence cascade;
drop function if exists private.sourcing_ranked_request_is_valid cascade;
drop function if exists private.sourcing_ranked_request_profile_schema_version cascade;
drop function if exists private.sourcing_request_profile_schema_version cascade;
drop function if exists private.sourcing_request_v1_is_valid cascade;
drop function if exists private.sourcing_request_v2_is_valid cascade;
drop function if exists private.sourcing_route_sort_wire cascade;
drop function if exists private.sourcing_run_candidate_signals_settled cascade;
drop function if exists private.sourcing_run_capability_is_current cascade;
drop function if exists private.sourcing_run_cost_snapshot cascade;
drop function if exists private.sourcing_run_counts_snapshot cascade;
drop function if exists private.sourcing_run_progress_checksum cascade;
drop function if exists private.sourcing_run_reads_enriched_evidence cascade;
drop function if exists private.sourcing_run_released_route_count cascade;
drop function if exists private.sourcing_run_result_enrichment_json cascade;
drop function if exists private.sourcing_run_result_evaluation_json cascade;
drop function if exists private.sourcing_run_route_allocation_json cascade;
drop function if exists private.sourcing_run_route_dispatch_request cascade;
drop function if exists private.sourcing_run_route_is_released cascade;
drop function if exists private.sourcing_run_route_request_is_valid cascade;
drop function if exists private.sourcing_run_selected_returned_count cascade;
drop function if exists private.sourcing_run_stage_median_evidence_coverage cascade;
drop function if exists private.sourcing_scoring_criteria_json cascade;
drop function if exists private.sourcing_scoring_criteria_v2_json cascade;
drop function if exists private.sourcing_scoring_criterion_evidence_json cascade;
drop function if exists private.sourcing_scoring_failure_sub_code_is_valid cascade;
drop function if exists private.sourcing_scoring_manifest_is_valid cascade;
drop function if exists private.sourcing_scoring_manifest_v1_is_valid cascade;
drop function if exists private.sourcing_scoring_manifest_v2_is_valid cascade;
drop function if exists private.sourcing_scoring_policy_is_ready cascade;
drop function if exists private.sourcing_scoring_retryable_failure_sub_code_is_valid cascade;
drop function if exists private.sourcing_scoring_stage_limits cascade;
drop function if exists private.sourcing_scoring_truncated_value_matches cascade;
drop function if exists private.sourcing_search_admission_proof_v2_is_valid cascade;
drop function if exists private.sourcing_search_contains_contact_data cascade;
drop function if exists private.sourcing_search_failure_code_valid cascade;
drop function if exists private.sourcing_search_profile_record_valid cascade;
drop function if exists private.sourcing_search_settlement_valid cascade;
drop function if exists private.sourcing_signal_probe_counts cascade;
drop function if exists private.sourcing_signal_probe_ids_valid cascade;
drop function if exists private.sourcing_signal_probe_person_id cascade;
drop function if exists private.sourcing_snapshot_field_rows cascade;
drop function if exists private.sourcing_stage_2_replacement_increment_milli_usd cascade;
drop function if exists private.sourcing_strategy_ai_cost_policy cascade;
drop function if exists private.sourcing_strategy_snapshot cascade;
drop function if exists private.sourcing_surface_identifier_hashes cascade;
drop function if exists private.sourcing_surface_state_token cascade;
drop function if exists private.sourcing_whole_months_between cascade;
drop function if exists private.strategy_agent_business_data_envelope cascade;
drop function if exists private.strategy_agent_grounding_json cascade;
drop function if exists private.strategy_agent_history_json cascade;
drop function if exists private.strategy_agent_input_json cascade;
drop function if exists private.strategy_agent_lineage_is_valid cascade;
drop function if exists private.strategy_agent_message_source_key cascade;
drop function if exists private.strategy_agent_proposal_checksum cascade;
drop function if exists private.strategy_autocomplete_fields_v1 cascade;
drop function if exists private.strategy_brain_coordinates_are_valid cascade;
drop function if exists private.strategy_canonical_json cascade;
drop function if exists private.strategy_capability_context_v1_is_valid cascade;
drop function if exists private.strategy_capability_response_evidence_v1 cascade;
drop function if exists private.strategy_capability_value_checks_v1 cascade;
drop function if exists private.strategy_company_brain_source_key cascade;
drop function if exists private.strategy_company_brain_version_is_ready cascade;
drop function if exists private.strategy_company_cohort_list_is_valid cascade;
drop function if exists private.strategy_company_cohort_query_v3_is_valid cascade;
drop function if exists private.strategy_company_cohort_route_v3_is_valid cascade;
drop function if exists private.strategy_company_cohort_text_is_canonical cascade;
drop function if exists private.strategy_compatibility_grounding_json cascade;
drop function if exists private.strategy_compatibility_proposal_checksum cascade;
drop function if exists private.strategy_content_checksum cascade;
drop function if exists private.strategy_contract_pair_is_supported cascade;
drop function if exists private.strategy_correlated_hard_move_is_valid cascade;
drop function if exists private.strategy_criteria_json_from_rows cascade;
drop function if exists private.strategy_criteria_v1_is_valid cascade;
drop function if exists private.strategy_criteria_v2_is_valid cascade;
drop function if exists private.strategy_criteria_v3_is_valid cascade;
drop function if exists private.strategy_criterion_evidence_kinds_valid cascade;
drop function if exists private.strategy_criterion_prose_text_v4 cascade;
drop function if exists private.strategy_direct_change_is_valid cascade;
drop function if exists private.strategy_direct_grounding_json cascade;
drop function if exists private.strategy_direct_lineage_is_valid cascade;
drop function if exists private.strategy_expansion_basis_is_current cascade;
drop function if exists private.strategy_expansion_output_is_valid cascade;
drop function if exists private.strategy_feedback_event_is_eligible cascade;
drop function if exists private.strategy_feedback_review_basis_is_current cascade;
drop function if exists private.strategy_feedback_review_output_is_valid cascade;
drop function if exists private.strategy_filter_all_ids cascade;
drop function if exists private.strategy_filter_document_scopes cascade;
drop function if exists private.strategy_filter_group_is_valid cascade;
drop function if exists private.strategy_filter_item_context_map cascade;
drop function if exists private.strategy_filter_leaf_context_rows cascade;
drop function if exists private.strategy_filter_leaf_ids cascade;
drop function if exists private.strategy_filter_leaf_is_valid cascade;
drop function if exists private.strategy_filter_leaf_map cascade;
drop function if exists private.strategy_filter_leaf_rows cascade;
drop function if exists private.strategy_filter_leaf_v3_is_valid cascade;
drop function if exists private.strategy_filter_leaves_contradict cascade;
drop function if exists private.strategy_filter_leaves_share_route cascade;
drop function if exists private.strategy_filter_route_leaves cascade;
drop function if exists private.strategy_filter_routes_v3_are_valid cascade;
drop function if exists private.strategy_filters_v1_is_valid cascade;
drop function if exists private.strategy_filters_v2_as_v1 cascade;
drop function if exists private.strategy_filters_v2_is_valid cascade;
drop function if exists private.strategy_filters_v3_as_v2 cascade;
drop function if exists private.strategy_filters_v3_conflicts_absent cascade;
drop function if exists private.strategy_filters_v3_is_valid cascade;
drop function if exists private.strategy_filters_v3_patch_function cascade;
drop function if exists private.strategy_generated_anti_patterns_are_grounded cascade;
drop function if exists private.strategy_generated_coordinates_are_grounded cascade;
drop function if exists private.strategy_generation_current_iteration cascade;
drop function if exists private.strategy_generation_job_refusals cascade;
drop function if exists private.strategy_grounding_checksum cascade;
drop function if exists private.strategy_grounding_json_from_rows cascade;
drop function if exists private.strategy_grounding_v1_is_valid cascade;
drop function if exists private.strategy_hard_leaf_is_eligible cascade;
drop function if exists private.strategy_indexed_checks_are_exact cascade;
drop function if exists private.strategy_indexed_literals cascade;
drop function if exists private.strategy_indexed_preflight_wait_ms cascade;
drop function if exists private.strategy_json_has_exact_keys cascade;
drop function if exists private.strategy_legacy_snapshot_checksum cascade;
drop function if exists private.strategy_prompt_mapping_contract_id cascade;
drop function if exists private.strategy_ranked_route_query_is_valid cascade;
drop function if exists private.strategy_readiness_snapshot cascade;
drop function if exists private.strategy_regeneration_reason cascade;
drop function if exists private.strategy_remove_filter_node cascade;
drop function if exists private.strategy_remove_hard_clause cascade;
drop function if exists private.strategy_role_brain_source_key cascade;
drop function if exists private.strategy_sha256 cascade;
drop function if exists private.strategy_supported_content_is_valid cascade;
drop function if exists private.strategy_v2_snapshot_is_supported cascade;
drop function if exists private.strategy_version_generation_prompt_id cascade;
drop function if exists private.strategy_version_generation_route_pools cascade;
drop function if exists private.strategy_version_regeneration_reason cascade;
drop function if exists private.submit_strategy_agent_message cascade;
drop function if exists private.supersede_strategy_generation_candidates cascade;
drop function if exists private.surface_candidate_import_results cascade;
drop function if exists private.surface_sourcing_run_results cascade;
drop function if exists private.validate_repeat_sourcing_run_feedback_review cascade;
drop function if exists private.validate_sourcing_idempotency_terminal cascade;
drop function if exists private.validate_sourcing_run_job cascade;
drop function if exists private.validate_strategy_agent_ai_run_provenance cascade;
drop function if exists private.validate_strategy_agent_turn cascade;
drop function if exists private.validate_strategy_ai_run_provenance cascade;
drop function if exists private.validate_strategy_approval cascade;
drop function if exists private.validate_strategy_change_proposal cascade;
drop function if exists private.validate_strategy_compatibility_version cascade;
drop function if exists private.validate_strategy_feedback_v1 cascade;
drop function if exists private.validate_strategy_generation_job cascade;
drop function if exists private.validate_strategy_idempotency_terminal cascade;
drop function if exists private.validate_strategy_message_sources cascade;
drop function if exists private.validate_strategy_v2_version cascade;
drop function if exists private.validate_strategy_v2_version_trigger cascade;

-- Legacy copies the lane migrations kept under renamed identifiers.
drop function if exists private.load_strategy_agent_input_pre_a5_04(uuid, uuid) cascade;
drop function if exists private.load_strategy_generation_input_pre_a5_04(uuid, uuid) cascade;
drop function if exists private.recover_strategy_generation_work(integer) cascade;
drop function if exists private.register_strategy_generation_workflow_run(uuid, uuid, text, uuid) cascade;
drop function if exists private.repair_candidate_import_row_v2(uuid, uuid, uuid, uuid, uuid, integer, jsonb, text, uuid, uuid, jsonb) cascade;
drop function if exists private.strategy_content_checksum_v1(jsonb, jsonb) cascade;
drop function if exists private.strategy_grounding_v1_historical_is_valid(jsonb, jsonb, jsonb) cascade;
drop function if exists private.strategy_grounding_v1_is_valid_pre_agent(jsonb, jsonb, jsonb) cascade;
drop function if exists private.validate_strategy_v2_version_pre_a5_04(uuid) cascade;
drop function if exists private.validate_strategy_v2_version_pre_agent(uuid) cascade;
drop function if exists private.validate_strategy_v2_version_pre_expansion(uuid) cascade;
drop function if exists private.validate_strategy_v2_version_pre_feedback_review(uuid) cascade;

-- ---------------------------------------------------------------------------
-- Step 3: restore the V1 baseline shape of the eleven tables the baseline
-- (20260830020852) pre-created and the lanes then extended. They end up
-- empty; that is intended. The PRD object model and the kept tables'
-- foreign keys into them are preserved for the future flow.
-- ---------------------------------------------------------------------------

drop table if exists app.criterion_evaluations cascade;
drop table if exists app.candidate_evaluations cascade;
drop table if exists app.sourcing_run_results cascade;
drop table if exists app.sourcing_runs cascade;
drop table if exists app.strategy_feedback_review_inputs cascade;
drop table if exists app.strategy_feedback_reviews cascade;
drop table if exists app.strategy_expansion_proposals cascade;
drop table if exists app.strategy_approvals cascade;
drop table if exists app.strategy_criteria cascade;
drop table if exists app.strategy_versions cascade;
drop table if exists app.strategies cascade;

-- With every lane-owned reference removed, delete lane rows from shared
-- tables in dependency order and restore the two generic immutability guards.
delete from app.ai_run_sources
where ai_run_id in (
  select id from app.ai_runs
  where capability = any(array[
    'strategy_generation',
    'strategy_agent_response',
    'strategy_expansion',
    'strategy_feedback_review',
    'candidate_scoring'
  ]::text[])
);

delete from app.ai_runs
where capability = any(array[
  'strategy_generation',
  'strategy_agent_response',
  'strategy_expansion',
  'strategy_feedback_review',
  'candidate_scoring'
]::text[]);

-- Prompt rows are immutable at runtime; suspend the baseline trigger for
-- exactly this delete after every referencing lane row has been removed.
alter table app.ai_prompt_versions
  disable trigger ai_prompt_versions_immutable;
delete from app.ai_prompt_versions
where capability = any(array[
  'strategy_generation',
  'strategy_agent_response',
  'strategy_expansion',
  'strategy_feedback_review',
  'candidate_scoring'
]::text[]);
alter table app.ai_prompt_versions
  enable trigger ai_prompt_versions_immutable;

delete from app.job_runs
where job_type = any(array[
  'generate-strategy-v1',
  'respond-to-strategy-message-v1',
  'generate-strategy-expansion-v1',
  'generate-strategy-feedback-review-v1',
  'execute-sourcing-run-v1',
  'evaluate-sourcing-result-v1',
  'enrich-sourcing-top-k-v1',
  'execute-candidate-import-v1'
]::text[]);

delete from app.outbox_events
where event_type = any(array[
  'provena/strategy.generate.requested.v1',
  'provena/strategy-agent.respond.requested.v1',
  'provena/strategy-expansion.generate.requested.v1',
  'provena/strategy-feedback-review.generate.requested.v1',
  'provena/sourcing-run.execute.requested.v1',
  'provena/sourcing-run.enrich.requested.v1',
  'provena/sourcing-result.evaluate.requested.v1',
  'provena/candidate-import.execute.requested.v1'
]::text[]);

delete from app.idempotency_records
where scope like 'strategy%'
  or scope like 'sourcing%'
  or scope like 'candidate%import%'
  or scope like 'company-cohort%'
  or scope like 'employer-facts%'
  or scope like 'signal-probe%'
  or scope like 'role.activate_sourcing%';

delete from app.feedback_events
where kind = 'strategy_edit';

delete from app.contact_safety_checks
where phase = 'surface'
  or overridden_check_id is not null;

create trigger ai_run_sources_immutable
before update or delete on app.ai_run_sources
for each row execute function private.reject_immutable_product_row();

create trigger feedback_events_immutable
before update or delete on app.feedback_events
for each row execute function private.reject_immutable_product_row();

create table app.strategies (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  current_version_id uuid,
  latest_approved_version_id uuid,
  lock_version bigint not null default 0,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  updated_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategies_pkey primary key (id),
  constraint strategies_role_id_key unique (role_id),
  constraint strategies_id_key unique (id),
  constraint strategies_lock_version_check check (lock_version >= 0)
);

create table app.strategy_versions (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_id uuid not null,
  version_number integer not null,
  parent_version_id uuid,
  source app.strategy_version_source not null,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid,
  filters_json jsonb not null,
  filters_display_text text not null,
  criteria_display_text text not null,
  generation_prompt text,
  change_reason text,
  readable_diff_json jsonb,
  ai_run_id uuid,
  created_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint strategy_versions_pkey primary key (id),
  constraint strategy_versions_strategy_version_key unique (strategy_id, version_number),
  constraint strategy_versions_id_strategy_key unique (id, strategy_id),
  constraint strategy_versions_version_check check (version_number > 0),
  constraint strategy_versions_human_edit_check check (
    source <> 'human_edit'
    or (
      created_by_member_id is not null
      and change_reason is not null
      and pg_catalog.btrim(change_reason) <> ''
    )
  ),
  constraint strategy_versions_prompt_check check (
    source <> 'prompt_generated' or generation_prompt is not null
  )
);

create table app.strategy_criteria (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_version_id uuid not null,
  criterion_key text not null,
  label text not null,
  description text not null,
  effect text not null,
  weight_label text not null,
  weight numeric(8, 4) not null,
  ordinal integer not null,
  source_role_brain_item_key text,
  constraint strategy_criteria_pkey primary key (id),
  constraint strategy_criteria_version_criterion_key unique (
    strategy_version_id,
    criterion_key
  ),
  constraint strategy_criteria_version_ordinal_key unique (
    strategy_version_id,
    ordinal
  ),
  constraint strategy_criteria_effect_check check (
    effect in ('positive', 'penalty', 'hard_exclude')
  ),
  constraint strategy_criteria_weight_label_check check (
    weight_label in ('low', 'medium', 'high')
  ),
  constraint strategy_criteria_weight_check check (weight >= 0),
  constraint strategy_criteria_ordinal_check check (ordinal >= 0)
);

create table app.strategy_approvals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  strategy_version_id uuid not null,
  approved_by_member_id uuid not null,
  approved_at timestamptz not null,
  constraint strategy_approvals_pkey primary key (id),
  constraint strategy_approvals_version_key unique (strategy_version_id)
);

create table app.strategy_expansion_proposals (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  triggering_run_id uuid not null,
  base_strategy_version_id uuid not null,
  ai_run_id uuid not null,
  proposed_diff_json jsonb not null,
  explanation text not null,
  status text not null default 'pending',
  result_strategy_version_id uuid,
  acted_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  acted_at timestamptz,
  constraint strategy_expansion_proposals_pkey primary key (id),
  constraint strategy_expansion_proposals_status_check check (
    status in ('pending', 'approved', 'edited', 'rejected')
  ),
  constraint strategy_expansion_proposals_action_check check (
    (status = 'pending' and acted_by_member_id is null and acted_at is null)
    or (status <> 'pending' and acted_by_member_id is not null and acted_at is not null)
  ),
  constraint strategy_expansion_proposals_result_check check (
    (status in ('approved', 'edited') and result_strategy_version_id is not null)
    or (status in ('pending', 'rejected') and result_strategy_version_id is null)
  )
);

create index strategy_expansion_role_status_created_idx
  on app.strategy_expansion_proposals (role_id, status, created_at desc);

create table app.strategy_feedback_reviews (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  after_sourcing_run_id uuid not null,
  base_strategy_version_id uuid not null,
  feedback_cutoff_at timestamptz not null,
  feedback_limit smallint not null default 50,
  input_count smallint not null default 0,
  ai_run_id uuid,
  outcome text,
  readable_diff_json jsonb,
  result_strategy_version_id uuid,
  status text not null default 'pending',
  acted_by_member_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  acted_at timestamptz,
  constraint strategy_feedback_reviews_pkey primary key (id),
  constraint strategy_feedback_reviews_limit_check check (feedback_limit between 1 and 50),
  constraint strategy_feedback_reviews_input_count_check check (
    input_count between 0 and feedback_limit
  ),
  constraint strategy_feedback_reviews_outcome_check check (
    outcome is null or outcome in ('no_change', 'strategy_changed')
  ),
  constraint strategy_feedback_reviews_status_check check (
    status in ('pending', 'accepted', 'rejected')
  ),
  constraint strategy_feedback_reviews_accepted_outcome_check check (
    status <> 'accepted' or outcome is not null
  ),
  constraint strategy_feedback_reviews_action_check check (
    (status = 'pending' and acted_by_member_id is null and acted_at is null)
    or (status <> 'pending' and acted_by_member_id is not null and acted_at is not null)
  ),
  constraint strategy_feedback_reviews_result_check check (
    (outcome = 'strategy_changed' and result_strategy_version_id is not null)
    or (outcome is distinct from 'strategy_changed' and result_strategy_version_id is null)
  )
);

create unique index strategy_feedback_reviews_one_accepted_idx
  on app.strategy_feedback_reviews (
    role_id,
    after_sourcing_run_id,
    base_strategy_version_id
  )
  where status = 'accepted';

create table app.strategy_feedback_review_inputs (
  strategy_feedback_review_id uuid not null,
  ordinal integer not null,
  feedback_event_id uuid not null,
  constraint strategy_feedback_review_inputs_pkey primary key (
    strategy_feedback_review_id,
    feedback_event_id
  ),
  constraint strategy_feedback_review_inputs_review_ordinal_key unique (
    strategy_feedback_review_id,
    ordinal
  ),
  constraint strategy_feedback_review_inputs_ordinal_check check (ordinal >= 0)
);

create table app.sourcing_runs (
  id uuid not null default pg_catalog.gen_random_uuid(),
  role_id uuid not null,
  run_number integer not null,
  source app.run_source not null,
  source_import_id uuid,
  strategy_version_id uuid not null,
  strategy_feedback_review_id uuid,
  role_brain_version_id uuid not null,
  company_brain_version_id uuid,
  requested_batch_size smallint not null default 300,
  status app.run_status not null default 'queued',
  provider_query_json jsonb,
  provider_cursor_json jsonb,
  returned_count integer not null default 0,
  net_new_count integer not null default 0,
  qualified_count integer not null default 0,
  requested_by_member_id uuid not null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  failure_code text,
  failure_detail text,
  constraint sourcing_runs_pkey primary key (id),
  constraint sourcing_runs_role_run_number_key unique (role_id, run_number),
  constraint sourcing_runs_run_number_check check (run_number > 0),
  constraint sourcing_runs_source_import_check check (
    (source = 'crust_search' and source_import_id is null)
    or (source in ('candidate_csv', 'linkedin_url_import') and source_import_id is not null)
  ),
  constraint sourcing_runs_batch_size_check check (
    source <> 'crust_search' or requested_batch_size between 100 and 500
  ),
  constraint sourcing_runs_counts_check check (
    returned_count >= 0
    and net_new_count >= 0
    and qualified_count >= 0
    and net_new_count <= returned_count
    and qualified_count <= returned_count
  ),
  constraint sourcing_runs_completion_check check (
    (status in ('completed', 'failed', 'cancelled') and completed_at is not null)
    or (status in ('queued', 'running', 'evaluating', 'partially_completed') and completed_at is null)
  )
);

create index sourcing_runs_role_run_number_idx
  on app.sourcing_runs (role_id, run_number desc);
create index sourcing_runs_status_created_idx on app.sourcing_runs (status, created_at);
create unique index sourcing_runs_one_active_crust_idx
  on app.sourcing_runs (role_id)
  where source = 'crust_search'
    and status in ('queued', 'running', 'evaluating', 'partially_completed');

create table app.sourcing_run_results (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_id uuid not null,
  role_id uuid not null,
  strategy_version_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid,
  profile_snapshot_id uuid not null,
  provider_rank integer,
  is_net_new boolean not null,
  eligibility text not null,
  exclusion_reason text,
  review_disposition text not null default 'pending',
  contact_safety_check_id uuid,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  reviewed_at timestamptz,
  constraint sourcing_run_results_pkey primary key (id),
  constraint sourcing_run_results_run_person_key unique (sourcing_run_id, person_id),
  constraint sourcing_run_results_eligibility_check check (
    eligibility in ('eligible', 'suppressed', 'recent_contact', 'duplicate', 'error')
  ),
  constraint sourcing_run_results_disposition_check check (
    review_disposition in ('pending', 'approved', 'rejected', 'skipped', 'not_reviewable')
  ),
  constraint sourcing_run_results_candidacy_check check (
    (eligibility = 'eligible' and candidacy_id is not null)
    or (eligibility <> 'eligible' and candidacy_id is null)
  ),
  constraint sourcing_run_results_provider_rank_check check (
    provider_rank is null or provider_rank > 0
  )
);

create index sourcing_run_results_review_queue_idx
  on app.sourcing_run_results (
    sourcing_run_id,
    eligibility,
    review_disposition,
    provider_rank
  );

create table app.candidate_evaluations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  sourcing_run_result_id uuid not null,
  role_id uuid not null,
  person_id uuid not null,
  candidacy_id uuid,
  strategy_version_id uuid not null,
  profile_snapshot_id uuid not null,
  ai_run_id uuid not null,
  score numeric(8, 4) not null,
  tier smallint not null,
  ranking_reason text not null,
  thresholds_version integer not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint candidate_evaluations_pkey primary key (id),
  constraint candidate_evaluations_result_ai_run_key unique (
    sourcing_run_result_id,
    ai_run_id
  ),
  constraint candidate_evaluations_score_check check (score between 0 and 100),
  constraint candidate_evaluations_tier_check check (tier between 1 and 3),
  constraint candidate_evaluations_thresholds_check check (thresholds_version > 0)
);

create table app.criterion_evaluations (
  id uuid not null default pg_catalog.gen_random_uuid(),
  candidate_evaluation_id uuid not null,
  strategy_criterion_id uuid not null,
  strategy_version_id uuid not null,
  outcome text not null,
  score_contribution numeric(8, 4) not null,
  explanation text not null,
  evidence_json jsonb not null,
  created_at timestamptz not null default pg_catalog.transaction_timestamp(),
  constraint criterion_evaluations_pkey primary key (id),
  constraint criterion_evaluations_candidate_criterion_key unique (
    candidate_evaluation_id,
    strategy_criterion_id
  ),
  constraint criterion_evaluations_outcome_check check (
    outcome in ('matched', 'missed', 'unknown', 'not_applicable')
  ),
  constraint criterion_evaluations_score_check check (
    score_contribution between -100 and 100
  )
);

-- The baseline's immutability guards on the recreated shells.
create trigger candidate_evaluations_immutable
before update or delete on app.candidate_evaluations
for each row execute function private.reject_immutable_product_row();
create trigger criterion_evaluations_immutable
before update or delete on app.criterion_evaluations
for each row execute function private.reject_immutable_product_row();
create trigger strategy_approvals_immutable
before update or delete on app.strategy_approvals
for each row execute function private.reject_immutable_product_row();
create trigger strategy_criteria_immutable
before update or delete on app.strategy_criteria
for each row execute function private.reject_immutable_product_row();
create trigger strategy_feedback_review_inputs_immutable
before update or delete on app.strategy_feedback_review_inputs
for each row execute function private.reject_immutable_product_row();
create trigger strategy_versions_immutable
before update or delete on app.strategy_versions
for each row execute function private.reject_immutable_product_row();

-- The composite keys the baseline added after its create statements; the
-- foreign keys below reference them.
alter table app.sourcing_runs
  add constraint sourcing_runs_id_role_key unique (id, role_id);
alter table app.sourcing_runs
  add constraint sourcing_runs_id_role_strategy_key unique (
    id,
    role_id,
    strategy_version_id
  );
alter table app.strategy_criteria
  add constraint strategy_criteria_id_strategy_key unique (id, strategy_version_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_role_person_key unique (id, role_id, person_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_candidacy_key unique (id, candidacy_id);
alter table app.sourcing_run_results
  add constraint sourcing_run_results_id_provenance_key unique (
    id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  );
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_role_person_key unique (id, role_id, person_id);
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_candidacy_key unique (id, candidacy_id);
alter table app.candidate_evaluations
  add constraint candidate_evaluations_id_strategy_key unique (id, strategy_version_id);

alter table app.strategies
  add constraint strategies_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategies
  add constraint strategies_current_version_fkey
  foreign key (current_version_id, id)
  references app.strategy_versions (id, strategy_id)
  on delete restrict deferrable initially deferred;
alter table app.strategies
  add constraint strategies_latest_approved_version_fkey
  foreign key (latest_approved_version_id, id)
  references app.strategy_versions (id, strategy_id)
  on delete restrict deferrable initially deferred;

alter table app.strategy_versions
  add constraint strategy_versions_strategy_id_fkey
  foreign key (strategy_id) references app.strategies (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_parent_version_fkey
  foreign key (parent_version_id, strategy_id)
  references app.strategy_versions (id, strategy_id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_role_brain_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_company_brain_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_versions
  add constraint strategy_versions_created_by_member_id_fkey
  foreign key (created_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_criteria
  add constraint strategy_criteria_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;

alter table app.strategy_approvals
  add constraint strategy_approvals_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.strategy_approvals
  add constraint strategy_approvals_approved_by_member_id_fkey
  foreign key (approved_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_triggering_run_id_fkey
  foreign key (triggering_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_base_version_id_fkey
  foreign key (base_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_result_version_id_fkey
  foreign key (result_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_expansion_proposals
  add constraint strategy_expansion_proposals_acted_by_member_id_fkey
  foreign key (acted_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_after_run_id_fkey
  foreign key (after_sourcing_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_base_version_id_fkey
  foreign key (base_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_result_version_id_fkey
  foreign key (result_strategy_version_id)
  references app.strategy_versions (id) on delete restrict;
alter table app.strategy_feedback_reviews
  add constraint strategy_feedback_reviews_acted_by_member_id_fkey
  foreign key (acted_by_member_id) references app.members (id) on delete restrict;

alter table app.strategy_feedback_review_inputs
  add constraint strategy_feedback_review_inputs_review_id_fkey
  foreign key (strategy_feedback_review_id)
  references app.strategy_feedback_reviews (id) on delete restrict;
alter table app.strategy_feedback_review_inputs
  add constraint strategy_feedback_review_inputs_feedback_event_id_fkey
  foreign key (feedback_event_id) references app.feedback_events (id) on delete restrict;

alter table app.sourcing_runs
  add constraint sourcing_runs_role_id_fkey
  foreign key (role_id) references app.roles (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_source_import_id_fkey
  foreign key (source_import_id) references app.imports (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_feedback_review_id_fkey
  foreign key (strategy_feedback_review_id)
  references app.strategy_feedback_reviews (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_role_brain_version_id_fkey
  foreign key (role_brain_version_id)
  references app.role_brain_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_company_brain_version_id_fkey
  foreign key (company_brain_version_id)
  references app.company_brain_versions (id) on delete restrict;
alter table app.sourcing_runs
  add constraint sourcing_runs_requested_by_member_id_fkey
  foreign key (requested_by_member_id) references app.members (id) on delete restrict;

alter table app.sourcing_run_results
  add constraint sourcing_run_results_sourcing_run_id_fkey
  foreign key (sourcing_run_id, role_id, strategy_version_id)
  references app.sourcing_runs (id, role_id, strategy_version_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_person_id_fkey
  foreign key (person_id) references app.people (id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_candidacy_id_fkey
  foreign key (candidacy_id, role_id, person_id)
  references app.candidacies (id, role_id, person_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_profile_snapshot_id_fkey
  foreign key (profile_snapshot_id, person_id)
  references app.person_profile_snapshots (id, person_id) on delete restrict;
alter table app.sourcing_run_results
  add constraint sourcing_run_results_contact_safety_check_id_fkey
  foreign key (contact_safety_check_id, role_id, person_id)
  references app.contact_safety_checks (id, role_id, person_id) on delete restrict;

alter table app.candidate_evaluations
  add constraint candidate_evaluations_run_result_id_fkey
  foreign key (
    sourcing_run_result_id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  )
  references app.sourcing_run_results (
    id,
    role_id,
    person_id,
    profile_snapshot_id,
    strategy_version_id
  ) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_result_candidacy_fkey
  foreign key (sourcing_run_result_id, candidacy_id)
  references app.sourcing_run_results (id, candidacy_id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_profile_snapshot_id_fkey
  foreign key (profile_snapshot_id, person_id)
  references app.person_profile_snapshots (id, person_id) on delete restrict;
alter table app.candidate_evaluations
  add constraint candidate_evaluations_ai_run_id_fkey
  foreign key (ai_run_id) references app.ai_runs (id) on delete restrict;

alter table app.criterion_evaluations
  add constraint criterion_evaluations_candidate_evaluation_id_fkey
  foreign key (candidate_evaluation_id, strategy_version_id)
  references app.candidate_evaluations (id, strategy_version_id) on delete restrict;
alter table app.criterion_evaluations
  add constraint criterion_evaluations_strategy_criterion_id_fkey
  foreign key (strategy_criterion_id, strategy_version_id)
  references app.strategy_criteria (id, strategy_version_id) on delete restrict;


alter table app.candidacies
  add constraint candidacies_latest_evaluation_id_fkey
  foreign key (latest_evaluation_id, id)
  references app.candidate_evaluations (id, candidacy_id) on delete restrict;

alter table app.review_actions
  add constraint review_actions_sourcing_run_result_id_fkey
  foreign key (sourcing_run_result_id, candidacy_id)
  references app.sourcing_run_results (id, candidacy_id) on delete restrict;
alter table app.review_bulk_operations
  add constraint review_bulk_operations_sourcing_run_id_fkey
  foreign key (sourcing_run_id) references app.sourcing_runs (id) on delete restrict;
alter table app.feedback_events
  add constraint feedback_events_strategy_version_id_fkey
  foreign key (strategy_version_id) references app.strategy_versions (id) on delete restrict;

do $restore_shell_table_security$
declare
  table_name text;
begin
  for table_name in select unnest(array[
    'strategies',
    'strategy_versions',
    'strategy_criteria',
    'strategy_approvals',
    'strategy_expansion_proposals',
    'strategy_feedback_reviews',
    'strategy_feedback_review_inputs',
    'sourcing_runs',
    'sourcing_run_results',
    'candidate_evaluations',
    'criterion_evaluations'
  ])
  loop
    execute pg_catalog.format(
      'alter table app.%I enable row level security',
      table_name
    );
    execute pg_catalog.format(
      'revoke all privileges on table app.%I from public, anon, authenticated, service_role, authenticator, provena_web, provena_worker, provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'grant select on table app.%I to provena_backup',
      table_name
    );
    execute pg_catalog.format(
      'create policy %I on app.%I as permissive for select to provena_backup using (true)',
      table_name || '_backup_select',
      table_name
    );
  end loop;
end
$restore_shell_table_security$;

-- ---------------------------------------------------------------------------
-- Step 4: revert lane changes to kept tables.
-- ---------------------------------------------------------------------------

alter table app.job_runs
  drop constraint if exists job_runs_trigger_kind_check,
  add constraint job_runs_trigger_kind_check check (
    trigger_kind is null or trigger_kind in (
      'initial', 'manual_initial_retry', 'legacy_start',
      'scheduled_refresh', 'manual_refresh', 'manual_legacy_reresearch'
    )
  ),
  drop constraint if exists job_runs_sourcing_run_shape_check,
  drop constraint if exists job_runs_strategy_feedback_review_shape_check,
  drop constraint if exists job_runs_candidate_import_shape_check,
  drop constraint if exists job_runs_strategy_agent_shape_check,
  drop constraint if exists job_runs_strategy_generation_shape_check;

drop index if exists app.job_runs_one_active_strategy_generation;
drop index if exists app.job_runs_strategy_generation_lease_idx;
drop index if exists app.job_runs_strategy_agent_lease_idx;
drop index if exists app.job_runs_one_active_company_brain_or_a4_strategy_work;
create unique index job_runs_one_active_company_brain_generation
on app.job_runs (subject_id)
where job_type = 'generate-company-brain-v1'
  and subject_type = 'company_brain'
  and status in ('pending', 'processing');

alter table app.ai_runs
  drop constraint if exists ai_runs_strategy_generation_metadata_check,
  drop constraint if exists ai_runs_strategy_agent_metadata_check,
  drop constraint if exists ai_runs_usage_measurement_check,
  add constraint ai_runs_usage_measurement_check check (
    usage_measurement_status is null
    or usage_measurement_status in ('unknown', 'reported')
  );

do $restore_ai_runs_not_null$
begin
  if not exists (
    select 1 from app.ai_runs
    where input_token_count is null
       or output_token_count is null
       or total_token_count is null
       or cost_minor is null
  ) then
    alter table app.ai_runs
      alter column input_token_count set not null,
      alter column output_token_count set not null,
      alter column total_token_count set not null,
      alter column cost_minor set not null;
  end if;
end
$restore_ai_runs_not_null$;

alter table app.ai_run_sources
  drop constraint if exists strategy_ai_run_sources_immutable;

alter table app.feedback_events
  drop column if exists strategy_edit_schema_version cascade;

alter table app.contact_safety_checks
  drop column if exists sourcing_run_result_id cascade,
  drop column if exists overridden_check_id cascade;

alter table app.imports
  drop column if exists sourcing_run_id cascade,
  drop column if exists input_checksum cascade,
  drop column if exists selection_checksum cascade,
  drop column if exists idempotency_key cascade,
  drop column if exists correlation_id cascade,
  drop column if exists url_lookup_release_blocked cascade;

alter table app.roles
  drop constraint if exists roles_id_company_id_key;

alter table app.role_brains
  drop constraint if exists role_brains_id_role_key;
alter table app.company_brains
  drop constraint if exists company_brains_id_company_key;
alter table app.role_brain_items
  drop constraint if exists role_brain_items_id_version_key;
alter table app.ai_prompt_versions
  drop constraint if exists ai_prompt_versions_id_schema_hash_key;

-- ---------------------------------------------------------------------------
-- Step 5: restore the shared functions a lane migration wrapped. Create Role
-- no longer inserts an app.strategies root.
-- ---------------------------------------------------------------------------

drop function if exists private.create_role_draft_core(
  uuid, uuid, uuid, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
) cascade;
alter function private.create_role_draft_core_pre_strategy(
  uuid, uuid, uuid, text, text, text, text, text, text, text,
  text, smallint, uuid, uuid
) rename to create_role_draft_core;
drop function if exists private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
) cascade;
alter function private.create_role_draft_with_company_jd_pre_strategy(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
) rename to create_role_draft_with_company_and_job_description;
grant execute on function private.create_role_draft_with_company_and_job_description(
  uuid, uuid, text, uuid, text, text, text, text, text, text, text,
  text, text, text, smallint, uuid, uuid
) to provena_web;

-- ---------------------------------------------------------------------------
-- Step 6: shared probe migration 20260908020500 keeps app.crust_token_rate_gate,
-- its discovery/token-gate functions and the three admission-proof validators
-- (search, profile and employer facts) that
-- private.crust_capability_discovery_observation_valid and
-- private.load_crust_capability_summary still call; only its two Sourcing-owned
-- tables and their Sourcing-only permit functions go.
-- ---------------------------------------------------------------------------

drop table if exists app.sourcing_provider_attempts cascade;
drop table if exists app.sourcing_endpoint_call_gates cascade;
drop function if exists private.lock_sourcing_endpoint_permit cascade;
drop function if exists private.release_sourcing_endpoint_permit cascade;
drop function if exists private.guard_sourcing_provider_attempt cascade;

update app.crust_token_rate_gate
set last_admission_id = null, last_endpoint = null, last_admitted_at = null
where last_endpoint in ('autocomplete', 'company');

alter table app.crust_token_rate_gate
  drop constraint if exists crust_token_rate_gate_last_admission_check,
  add constraint crust_token_rate_gate_last_admission_check check((
    (last_admission_id is null and last_endpoint is null and last_admitted_at is null) or
    (last_admission_id is not null and last_endpoint in ('discovery','search','profile','contact') and last_admitted_at is not null)) is true);

reset search_path;
reset role;

-- ---------------------------------------------------------------------------
-- Step 7: the candidate-imports Storage bucket. Supabase forbids deleting
-- storage rows from SQL (storage.protect_objects_delete and
-- storage.protect_buckets_delete), so the bucket and any objects in it are
-- removed through the Storage API as an operator step; this migration only
-- withdraws the policies that let Members reach it. Storage policies belong
-- to the storage schema, so like the migration that created them they run as
-- the migration's own role, after the migrator role is reset.
-- ---------------------------------------------------------------------------

drop policy if exists candidate_imports_member_insert on storage.objects;
drop policy if exists candidate_imports_member_select on storage.objects;
drop policy if exists candidate_imports_member_delete on storage.objects;

commit;
