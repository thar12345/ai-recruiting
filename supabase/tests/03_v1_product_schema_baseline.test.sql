begin;

select plan(40);

create temporary table expected_v1_product_tables (
  name text primary key
) on commit drop;

insert into expected_v1_product_tables (name)
values
  ('agent_conversations'),
  ('agent_job_watches'),
  ('agent_messages'),
  ('agent_proposed_actions'),
  ('agent_sourcing_briefs'),
  ('agent_tool_calls'),
  ('agent_turns'),
  ('ai_prompt_versions'),
  ('ai_run_sources'),
  ('ai_runs'),
  ('audit_events'),
  ('autonomous_sourcing_briefs'),
  ('autonomous_sourcing_company_lookups'),
  ('autonomous_sourcing_company_stages'),
  ('autonomous_sourcing_cycle_personas'),
  ('autonomous_sourcing_cycle_role_personas'),
  ('autonomous_sourcing_cycles'),
  ('autonomous_sourcing_exclusions'),
  ('autonomous_sourcing_judge_replay_batches'),
  ('autonomous_sourcing_judge_replay_results'),
  ('autonomous_sourcing_judge_replays'),
  ('autonomous_sourcing_judgement_batches'),
  ('autonomous_sourcing_judgements'),
  ('autonomous_sourcing_learning_dismissals'),
  ('autonomous_sourcing_learning_examples'),
  ('autonomous_sourcing_learning_line_decisions'),
  ('autonomous_sourcing_learning_lines'),
  ('autonomous_sourcing_learning_run_decisions'),
  ('autonomous_sourcing_learning_runs'),
  ('autonomous_sourcing_learning_versions'),
  ('autonomous_sourcing_learnings'),
  ('autonomous_sourcing_move_reads'),
  ('autonomous_sourcing_persona_run_uncovered_companies'),
  ('autonomous_sourcing_persona_runs'),
  ('autonomous_sourcing_persona_searches'),
  ('autonomous_sourcing_persona_upkeep_personas'),
  ('autonomous_sourcing_persona_upkeeps'),
  ('autonomous_sourcing_persona_versions'),
  ('autonomous_sourcing_policy_changes'),
  ('autonomous_sourcing_policy_versions'),
  ('autonomous_sourcing_replay_training_decisions'),
  ('autonomous_sourcing_results'),
  ('autonomous_sourcing_review_decisions'),
  ('autonomous_sourcing_role_brain_suggestion_checks'),
  ('autonomous_sourcing_role_brain_suggestion_evidence'),
  ('autonomous_sourcing_role_brain_suggestions'),
  ('autonomous_sourcing_role_persona_actions'),
  ('autonomous_sourcing_role_persona_companies'),
  ('autonomous_sourcing_role_persona_versions'),
  ('autonomous_sourcing_role_personas'),
  ('autonomous_sourcing_role_starts'),
  ('autonomous_sourcing_search_yields'),
  ('autonomous_sourcing_searches'),
  ('autonomous_sourcing_settings'),
  ('autonomous_sourcing_stage_lookups'),
  ('autonomous_sourcing_target_companies'),
  ('autonomous_sourcing_target_company_sources'),
  ('autonomous_sourcing_target_list_builds'),
  ('autonomous_sourcing_target_proposals'),
  ('booking_accounts'),
  ('booking_connect_invitations'),
  ('campaign_batch_dismissals'),
  ('campaign_bounce_acknowledgements'),
  ('campaign_copy_drafts'),
  ('campaign_memberships'),
  ('campaign_publication_batches'),
  ('campaign_steps'),
  ('campaign_versions'),
  ('campaigns'),
  ('candidacies'),
  ('candidacy_booking_refs'),
  ('candidate_compensation_estimates'),
  ('candidate_evaluations'),
  ('candidate_state_events'),
  ('career_facts_walks'),
  ('chat_pilot_members'),
  ('chat_rollout_policy'),
  ('client_company_stages'),
  ('client_connect_invitations'),
  ('client_connection_call_counters'),
  ('client_connection_calls'),
  ('client_connection_source_grants'),
  ('client_connections'),
  ('client_linkedin_attempts'),
  ('client_linkedin_invitations'),
  ('client_mailbox_assignments'),
  ('client_mailbox_invitations'),
  ('client_mailbox_oauth_sessions'),
  ('companies'),
  ('company_brain_items'),
  ('company_brain_sources'),
  ('company_brain_versions'),
  ('company_brains'),
  ('company_data_use_policies'),
  ('company_facts'),
  ('company_funding_rounds'),
  ('company_headcount_history'),
  ('company_logos'),
  ('company_profile_facts'),
  ('company_sending_domains'),
  ('company_suppression_identifiers'),
  ('company_suppressions'),
  ('contact_bounce_applications'),
  ('contact_methods'),
  ('contact_safety_checks'),
  ('contact_safety_subjects'),
  ('context_ask_results'),
  ('context_brain_build_inputs'),
  ('context_brain_builds'),
  ('context_brain_composition_daily_counters'),
  ('context_brain_item_evidence'),
  ('context_brain_items'),
  ('context_brain_sections'),
  ('context_brain_versions'),
  ('context_brains'),
  ('context_extraction_daily_counters'),
  ('context_fact_quotes'),
  ('context_facts'),
  ('context_item_daily_counters'),
  ('context_item_extraction_windows'),
  ('context_item_extractions'),
  ('context_item_imports'),
  ('context_item_parts'),
  ('context_item_refusals'),
  ('context_item_segments'),
  ('context_items'),
  ('context_redactions'),
  ('context_request_asks'),
  ('context_requests'),
  ('conversations'),
  ('criterion_evaluations'),
  ('criterion_verdict_corrections'),
  ('crust_token_rate_gate'),
  ('enrichment_attempts'),
  ('enrichment_call_gate'),
  ('enrichment_policy'),
  ('enrichment_work_items'),
  ('enrollment_control_transitions'),
  ('enrollment_conversations'),
  ('enrollment_holds'),
  ('exa_rate_gate'),
  ('export_rows'),
  ('exports'),
  ('external_actors'),
  ('feedback_events'),
  ('file_artifacts'),
  ('idempotency_records'),
  ('import_rows'),
  ('imports'),
  ('intake_transcripts'),
  ('integration_sync_cursors'),
  ('interested_reply_notifications'),
  ('job_description_versions'),
  ('job_runs'),
  ('landing_search_requests'),
  ('linkedin_action_admissions'),
  ('linkedin_action_refunds'),
  ('linkedin_admission_observations'),
  ('linkedin_campaign_stage_effects'),
  ('linkedin_campaign_stages'),
  ('linkedin_company_workspaces'),
  ('linkedin_control_execution_intents'),
  ('linkedin_control_executions'),
  ('linkedin_control_intents'),
  ('linkedin_control_observations'),
  ('linkedin_delivery_authorization_revocations'),
  ('linkedin_delivery_authorizations'),
  ('linkedin_delivery_capability_evidence'),
  ('linkedin_delivery_dispatches'),
  ('linkedin_delivery_effect_admissions'),
  ('linkedin_delivery_effect_members'),
  ('linkedin_delivery_effect_subjects'),
  ('linkedin_delivery_observations'),
  ('linkedin_delivery_policy'),
  ('linkedin_enrollment_actions'),
  ('linkedin_inbound_dispositions'),
  ('linkedin_inbox_polls'),
  ('linkedin_message_observations'),
  ('linkedin_physical_senders'),
  ('linkedin_provider_gates'),
  ('linkedin_reply_quarantine_resolutions'),
  ('linkedin_role_activations'),
  ('linkedin_role_delivery_cursors'),
  ('linkedin_role_resumes'),
  ('linkedin_role_senders'),
  ('linkedin_sender_accounts'),
  ('linkedin_sender_action_budgets'),
  ('linkedin_sender_incidents'),
  ('linkedin_sender_profile_owners'),
  ('linkedin_sequence_reviews'),
  ('linkedin_sequence_sender_contexts'),
  ('linkedin_sequence_states'),
  ('linkedin_sequence_versions'),
  ('linkedin_stage_participations'),
  ('linkedin_triage_replies'),
  ('local_outreach_acceptance_database_identity'),
  ('local_outreach_acceptance_effects'),
  ('local_outreach_acceptance_recipients'),
  ('local_outreach_acceptance_reconciliations'),
  ('local_outreach_acceptance_runs'),
  ('mailbox_send_ledger'),
  ('market_companies'),
  ('market_company_enrichment_fetches'),
  ('market_company_function_headcount_points'),
  ('market_company_headcount_points'),
  ('market_company_identifier_conflicts'),
  ('market_company_identifiers'),
  ('market_company_open_jobs_points'),
  ('market_company_openness_changes'),
  ('market_company_snapshots'),
  ('market_funding_rounds'),
  ('market_headcount_backfill_fetches'),
  ('market_headcount_backfill_requests'),
  ('market_news_company_candidates'),
  ('market_news_tasks'),
  ('market_refresh_request_jobs'),
  ('market_refresh_requests'),
  ('market_refresh_runs'),
  ('market_refresh_spend_reservations'),
  ('market_signal_changes'),
  ('market_signals'),
  ('market_tracking_requests'),
  ('mcp_oauth_authorization_requests'),
  ('mcp_oauth_clients'),
  ('mcp_oauth_grants'),
  ('mcp_oauth_tokens'),
  ('meeting_booking_alerts'),
  ('meeting_bookings'),
  ('members'),
  ('message_delivery_events'),
  ('message_draft_jobs'),
  ('message_draft_sources'),
  ('message_drafts'),
  ('message_participants'),
  ('message_revisions'),
  ('messages'),
  ('oauth_states'),
  ('operator_activity_intervals'),
  ('operator_tasks'),
  ('outbox_events'),
  ('outcome_events'),
  ('outcome_projection_cursors'),
  ('outreach_contact_history'),
  ('outreach_contact_identity_keys'),
  ('outreach_person_reservations'),
  ('people'),
  ('person_career_facts'),
  ('person_employment_stints'),
  ('person_highlights'),
  ('person_identifiers'),
  ('person_moves'),
  ('person_profile_refresh_queue_cursor'),
  ('person_profile_refreshes'),
  ('person_profile_snapshots'),
  ('provider_campaign_control_requests'),
  ('provider_campaign_control_settlement_receipts'),
  ('provider_campaign_serializations'),
  ('provider_campaign_transitions'),
  ('provider_campaigns'),
  ('provider_connections'),
  ('provider_object_mappings'),
  ('replies'),
  ('reply_classification_handoffs'),
  ('reply_classification_jobs'),
  ('reply_handoff_dispatches'),
  ('reply_label_event_notes'),
  ('reply_label_events'),
  ('reply_ownership_hold_obligations'),
  ('review_actions'),
  ('review_bulk_operations'),
  ('role_brain_approvals'),
  ('role_brain_change_proposal_evidence'),
  ('role_brain_change_proposals'),
  ('role_brain_change_sets'),
  ('role_brain_item_evidence'),
  ('role_brain_items'),
  ('role_brain_versions'),
  ('role_brains'),
  ('role_compensation_clarifications'),
  ('role_requests'),
  ('role_talent_studies'),
  ('role_talent_study_cursors'),
  ('role_talent_study_feeders'),
  ('role_target_events'),
  ('role_target_ranking_cursors'),
  ('role_target_ranking_requests'),
  ('role_target_recommendation_sets'),
  ('role_target_recommendations'),
  ('role_title_families'),
  ('roles'),
  ('scoped_sending_adoption_checks'),
  ('scoped_sending_adoption_receipts'),
  ('scoped_sending_calendar_amendments'),
  ('scoped_sending_calendar_checks'),
  ('scoped_sending_calendar_restorations'),
  ('scoped_sending_campaign_bindings'),
  ('scoped_sending_daily_allowance_amendments'),
  ('scoped_sending_day_planning_repairs'),
  ('scoped_sending_effect_admissions'),
  ('scoped_sending_enrollment_bindings'),
  ('scoped_sending_generation_successors'),
  ('scoped_sending_grant_days'),
  ('scoped_sending_grant_members'),
  ('scoped_sending_grant_revocations'),
  ('scoped_sending_grants'),
  ('scoped_sending_lead_bindings'),
  ('scoped_sending_recipient_amendments'),
  ('scoped_sending_stop_obligations'),
  ('scoped_sending_stop_receipts'),
  ('send_execution_reservations'),
  ('send_release_batch_members'),
  ('send_release_batches'),
  ('send_release_not_dispatched_settlements'),
  ('sending_address_current_owners'),
  ('sending_address_ownership'),
  ('sending_domains'),
  ('sending_history_corrections'),
  ('sending_inboxes'),
  ('sending_mailbox_identity_alignment_receipts'),
  ('sending_mailbox_identity_alignments'),
  ('sending_observations'),
  ('sending_outbound_evidence_acknowledgements'),
  ('sending_policy'),
  ('sending_release_authorization_revocations'),
  ('sending_release_authorizations'),
  ('sending_release_capability_evidence'),
  ('sending_release_effect_admissions'),
  ('sequence_enrollments'),
  ('sequence_send_plan_steps'),
  ('sequence_send_plans'),
  ('sequence_slot_fulfillments'),
  ('sequence_step_executions'),
  ('slack_channel_requests'),
  ('slack_channels'),
  ('slack_client_policy'),
  ('slack_installations'),
  ('slack_thread_events'),
  ('sourcing_chat_turns'),
  ('sourcing_judgement_batches'),
  ('sourcing_label_samples'),
  ('sourcing_rescore_batches'),
  ('sourcing_run_pages'),
  ('sourcing_run_results'),
  ('sourcing_runs'),
  ('sourcing_sample_labels'),
  ('sourcing_strategy_analysis_suggestions'),
  ('strategies'),
  ('strategy_approvals'),
  ('strategy_criteria'),
  ('strategy_expansion_proposals'),
  ('strategy_feedback_review_inputs'),
  ('strategy_feedback_reviews'),
  ('strategy_versions'),
  ('submission_decision_corrections'),
  ('submission_decisions'),
  ('submission_slack_transcript_chunks'),
  ('submission_transcript_messages'),
  ('submissions'),
  ('suppression_events'),
  ('talent_intelligence_policy_changes'),
  ('talent_intelligence_policy_versions'),
  ('talent_intelligence_spend_days'),
  ('talent_intelligence_spend_reservations'),
  ('talent_pool_entries'),
  ('talent_pool_refresh_state'),
  ('talent_role_function_assignments'),
  ('talent_role_kind_cursors'),
  ('talent_role_kinds'),
  ('tenure_baselines'),
  ('training_dataset_releases'),
  ('transcript_lines'),
  ('triage_edge_cases'),
  ('triage_reply_send_history_corrections'),
  ('triage_reply_sends'),
  ('triggered_suppression_applications'),
  ('webhook_dedupe_keys'),
  ('webhook_inbox');

select is(
  (
    select pg_catalog.array_agg(
      relation.relname::text
      order by relation.relname collate pg_catalog."C"
    )
    from pg_catalog.pg_class as relation
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and relation.relkind in ('p', 'r')
      and relation.relname <> 'schema_revisions'
  ),
  (
    select pg_catalog.array_agg(
      expected.name
      order by expected.name collate pg_catalog."C"
    )
    from expected_v1_product_tables as expected
  ),
  -- Composed from the expected list rather than typed, because two
  -- migrations adding one table each both write the same incremented
  -- number, git merges the identical edit without conflicting, and this
  -- figure is a description rather than an operand: it would drift by one
  -- per migration with nothing ever failing.
  'the application schema contains exactly the '
    || (select pg_catalog.count(*) from expected_v1_product_tables)
    || ' accepted product tables'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    where relation.relowner <> 'provena_migrator'::pg_catalog.regrole
  ),
  0,
  'every V1 product table has the non-login migration owner'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    where not relation.relrowsecurity
  ),
  0,
  'row-level security is enabled on every V1 product table'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    where expected.name <> 'enrichment_policy'
      and not pg_catalog.has_table_privilege(
      'provena_backup',
      relation.oid,
      'SELECT'
    )
  ),
  0,
  'the backup group has SELECT on every exported product table'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    where expected.name <> 'enrichment_policy'
      and not exists (
      select 1
      from pg_catalog.pg_policy as policy
      where policy.polrelid = relation.oid
        and policy.polpermissive
        and policy.polcmd in ('*', 'r')
        and 'provena_backup'::pg_catalog.regrole = any(policy.polroles)
        and pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) = 'true'
    )
  ),
  0,
  'every exported product table has a permissive read-all backup policy'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    inner join pg_catalog.pg_policy as policy
      on policy.polrelid = relation.oid
    where not policy.polpermissive
      and policy.polcmd in ('*', 'r')
      and (
        0::oid = any(policy.polroles)
        or 'provena_backup'::pg_catalog.regrole = any(policy.polroles)
      )
      and pg_catalog.pg_get_expr(policy.polqual, policy.polrelid) <> 'true'
  ),
  0,
  'no restrictive policy filters the exported backup view'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        'provena_backup',
        relation.oid,
        privilege_name
      )
    )
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    cross join unnest(
      array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']
    ) as privilege_names(privilege_name)
  ),
  'the backup group has no mutation privilege on product tables'
);

select ok(
  (
    select pg_catalog.bool_and(
      not pg_catalog.has_table_privilege(
        role_name,
        relation.oid,
        privilege_name
      )
    )
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    cross join unnest(
      array[
        'anon',
        'authenticated',
        'service_role',
        'authenticator',
        'provena_web',
        'provena_worker'
      ]
    ) as role_names(role_name)
    cross join unnest(
      array[
        'SELECT',
        'INSERT',
        'UPDATE',
        'DELETE',
        'TRUNCATE',
        'REFERENCES',
        'TRIGGER'
      ]
    ) as privilege_names(privilege_name)
  ),
  'API, web, and worker roles have no direct product-table privileges'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    inner join pg_catalog.pg_policy as policy
      on policy.polrelid = relation.oid
    where 0::oid = any(policy.polroles)
      or exists (
        select 1
        from pg_catalog.pg_roles as policy_role
        where policy_role.oid = any(policy.polroles)
          and policy_role.rolname in (
            'anon',
            'authenticated',
            'service_role',
            'authenticator',
            'provena_web',
            'provena_worker'
          )
      )
  ),
  0,
  'product-table policies do not activate API, web, or worker access'
);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_product_tables as expected
    inner join pg_catalog.pg_class as relation
      on relation.oid = pg_catalog.to_regclass('app.' || expected.name)
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        relation.relacl,
        pg_catalog.acldefault('r', relation.relowner)
      )
    ) as privilege
    where privilege.grantee = 0
  ),
  0,
  'PUBLIC receives no product-table privilege through an ACL'
);

select is(
  (
    select pg_catalog.jsonb_object_agg(
      enum_type.typname,
      enum_values.labels
      order by enum_type.typname collate pg_catalog."C"
    )
    from pg_catalog.pg_type as enum_type
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = enum_type.typnamespace
    cross join lateral (
      select pg_catalog.jsonb_agg(
        enum_value.enumlabel
        order by enum_value.enumsortorder
      ) as labels
      from pg_catalog.pg_enum as enum_value
      where enum_value.enumtypid = enum_type.oid
    ) as enum_values
    where namespace.nspname = 'app'
      and enum_type.typtype = 'e'
  ),
  '{
    "actor_kind": ["member", "person", "external_user", "system", "provider"],
    "brain_version_source": ["ai", "human_edit", "import"],
    "campaign_member_status": ["pending_enrichment", "email_eligible", "linkedin_only", "blocked", "enrolled", "completed"],
    "campaign_status": ["draft", "ready", "launched", "paused", "archived"],
    "candidate_pipeline_state": ["surfaced", "cpl_approved", "cpl_rejected", "published", "in_sequence", "replied", "submitted", "client_approved", "client_passed", "introduced", "scheduled", "interviewing", "offer", "hired", "offer_declined", "rejected_by_client"],
    "company_fact_source": ["crunchbase", "web_research", "member"],
    "company_status": ["active", "archived"],
    "connection_status": ["pending", "connected", "degraded", "disconnected", "revoked"],
    "contact_verification": ["unverified", "verified", "invalid", "risky"],
    "domain_status": ["requested", "provisioning", "warming", "ready", "failed", "retired"],
    "feedback_kind": ["cpl_rejection", "client_pass", "strategy_edit", "reply_label_correction", "manual_note", "triage_decline", "candidate_not_interested", "copy_redraft", "draft_regenerate", "cpl_approval"],
    "inbox_warmup_status": ["not_started", "warming", "ready", "paused", "failed", "retired"],
    "member_status": ["active", "revoked"],
    "message_channel": ["email", "linkedin", "slack"],
    "message_direction": ["inbound", "outbound", "internal"],
    "reply_label": ["interested", "not_interested", "other"],
    "review_action": ["approve", "reject", "skip"],
    "role_status": ["draft", "active", "paused", "archived"],
    "run_source": ["crust_search", "candidate_csv", "linkedin_url_import", "exa_search"],
    "run_status": ["queued", "running", "evaluating", "partially_completed", "completed", "failed", "cancelled"],
    "sequence_status": ["pending", "active", "stopping", "paused", "completed_no_response", "replied", "bounced", "suppressed", "stopped", "failed"],
    "strategy_version_source": ["brain_generated", "prompt_generated", "feedback_adjusted", "human_edit", "expansion"],
    "submission_status": ["draft", "posting", "pending", "approved", "passed", "bypassed", "post_failed", "awaiting_delivery", "withdrawn"],
    "work_status": ["pending", "processing", "succeeded", "failed", "dead_lettered", "cancelled"]
  }'::jsonb,
  'the app schema exposes exactly the accepted stable domain enums and labels'
);

select ok(
  exists (
    select 1
    from app.schema_revisions
    where revision = '20260830020852'
      and minimum_runtime_revision = '20260827114317'
      and release_sha is null
  ),
  'the V1 product baseline records its revision and preserves the runtime floor'
);

select ok(
  not pg_catalog.has_schema_privilege('provena_migrator', 'auth', 'USAGE')
  and not pg_catalog.has_column_privilege(
      'provena_migrator',
      'auth.users'::pg_catalog.regclass,
      'id',
      'REFERENCES'
    )
  and not exists (
    select 1
    from pg_catalog.pg_namespace as namespace
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        namespace.nspacl,
        pg_catalog.acldefault('n', namespace.nspowner)
      )
    ) as privilege
    where namespace.nspname = 'app'
      and privilege.grantee = 'postgres'::pg_catalog.regrole
      and privilege.privilege_type in ('CREATE', 'USAGE')
  )
  and not exists (
    select 1
    from pg_catalog.pg_type as type_row
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = type_row.typnamespace
    cross join lateral pg_catalog.aclexplode(
      coalesce(
        type_row.typacl,
        pg_catalog.acldefault('T', type_row.typowner)
      )
    ) as privilege
    where namespace.nspname = 'app'
      and type_row.typname = 'member_status'
      and privilege.grantee = 'postgres'::pg_catalog.regrole
      and privilege.privilege_type = 'USAGE'
  ),
  'Auth stays managed and the owner login retains no temporary app creation privileges'
);

create temporary table expected_v1_actor_checks (
  table_name text primary key,
  constraint_name text not null unique
) on commit drop;

insert into expected_v1_actor_checks (table_name, constraint_name)
values
  ('audit_events', 'audit_events_actor_check'),
  ('candidate_state_events', 'candidate_state_events_actor_check'),
  ('company_suppressions', 'company_suppressions_actor_check'),
  ('enrollment_control_transitions', 'enrollment_control_transitions_actor_check'),
  ('enrollment_holds', 'enrollment_holds_actor_check'),
  ('feedback_events', 'feedback_events_actor_check'),
  ('message_participants', 'message_participants_actor_check'),
  ('messages', 'messages_sender_actor_check'),
  ('reply_label_events', 'reply_label_events_actor_check'),
  ('submission_decisions', 'submission_decisions_actor_check'),
  ('suppression_events', 'suppression_events_actor_check');

select is(
  (
    select pg_catalog.array_agg(
      pg_catalog.format(
        '%s.%s',
        relation.relname,
        constraint_row.conname
      )
      order by relation.relname collate pg_catalog."C"
    )
    from pg_catalog.pg_constraint as constraint_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = constraint_row.conrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    where namespace.nspname = 'app'
      and constraint_row.contype = 'c'
      and constraint_row.conname like '%actor_check'
  ),
  (
    select pg_catalog.array_agg(
      pg_catalog.format('%s.%s', expected.table_name, expected.constraint_name)
      order by expected.table_name collate pg_catalog."C"
    )
    from expected_v1_actor_checks as expected
  ),
  'polymorphic actor references have exactly the accepted check constraints'
);

create temporary table expected_v1_critical_checks (
  table_name text not null,
  constraint_name text primary key
) on commit drop;

insert into expected_v1_critical_checks (table_name, constraint_name)
values
  ('ai_prompt_versions', 'ai_prompt_versions_lifecycle_check'),
  ('candidacies', 'candidacies_tier_check'),
  ('campaign_copy_drafts', 'campaign_copy_drafts_error_code_check'),
  ('campaign_copy_drafts', 'campaign_copy_drafts_outcome_check'),
  ('campaign_memberships', 'campaign_memberships_blocked_reason_check'),
  ('campaign_memberships', 'campaign_memberships_bounced_selection_check'),
  ('campaign_memberships', 'campaign_memberships_status_fields_check'),
  ('campaign_steps', 'campaign_steps_body_markup_check'),
  ('campaign_steps', 'campaign_steps_subject_check'),
  ('campaign_versions', 'campaign_versions_origin_check'),
  ('campaign_versions', 'campaign_versions_restored_from_check'),
  ('campaigns', 'campaigns_launch_check'),
  ('contact_safety_checks', 'contact_safety_checks_override_check'),
  ('contact_safety_checks', 'contact_safety_checks_phase_check'),
  ('contact_safety_checks', 'contact_safety_checks_recent_contact_outcome_check'),
  ('contact_safety_checks', 'contact_safety_checks_send_candidacy_check'),
  ('conversations', 'conversations_campaign_scope_check'),
  ('conversations', 'conversations_candidacy_scope_check'),
  ('conversations', 'conversations_submission_scope_check'),
  ('enrichment_attempts', 'enrichment_attempts_cost_check'),
  ('feedback_events', 'feedback_events_reason_check'),
  ('file_artifacts', 'file_artifacts_role_company_check'),
  ('job_description_versions', 'job_description_versions_fetch_error_check'),
  ('job_description_versions', 'job_description_versions_fetch_result_check'),
  ('members', 'members_status_timestamps_check'),
  ('message_drafts', 'message_drafts_sent_check'),
  ('messages', 'messages_matching_check'),
  ('messages', 'messages_sender_inbox_scope_check'),
  ('messages', 'messages_sender_provider_scope_check'),
  ('operator_activity_intervals', 'operator_activity_intervals_duration_check'),
  ('outbox_events', 'outbox_events_eligibility_check'),
  ('outbox_events', 'outbox_events_published_check'),
  ('outbox_events', 'outbox_events_terminal_claim_check'),
  ('provider_connections', 'provider_connections_scope_ownership_check'),
  ('roles', 'roles_weekly_target_check'),
  ('sending_domains', 'sending_domains_mapping_connection_check'),
  ('sending_inboxes', 'sending_inboxes_mapping_connection_check'),
  ('sending_inboxes', 'sending_inboxes_first_name_check'),
  ('sending_inboxes', 'sending_inboxes_last_name_check'),
  ('sending_inboxes', 'sending_inboxes_title_check'),
  ('sequence_enrollments', 'sequence_enrollments_contact_method_check'),
  ('sequence_step_executions', 'sequence_step_executions_message_required_check'),
  ('sequence_step_executions', 'sequence_step_executions_status_timestamps_check'),
  ('slack_installations', 'slack_installations_provider_check'),
  ('sourcing_chat_turns', 'sourcing_chat_turns_error_code_check'),
  ('sourcing_chat_turns', 'sourcing_chat_turns_outcome_check'),
  ('sourcing_run_results', 'sourcing_run_results_candidacy_check'),
  ('sourcing_runs', 'sourcing_runs_batch_size_check'),
  ('strategy_feedback_reviews', 'strategy_feedback_reviews_accepted_outcome_check'),
  ('submission_decisions', 'submission_decisions_source_actor_decision_check'),
  ('submissions', 'submissions_decided_check'),
  ('submissions', 'submissions_posted_check'),
  ('submissions', 'submissions_withdrawn_check'),
  ('webhook_inbox', 'webhook_inbox_identity_check');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_critical_checks as expected
    where not exists (
      select 1
      from pg_catalog.pg_constraint as constraint_row
      where constraint_row.conrelid =
          pg_catalog.to_regclass('app.' || expected.table_name)
        and constraint_row.conname = expected.constraint_name
        and constraint_row.contype = 'c'
        and constraint_row.convalidated
    )
  ),
  0,
  'critical product invariants are backed by validated check constraints'
);

create temporary table expected_v1_critical_foreign_keys (
  table_name text not null,
  constraint_name text not null,
  column_names text[] not null,
  referenced_schema text not null,
  referenced_table text not null,
  referenced_column_names text[] not null,
  delete_action pg_catalog."char" not null default 'r',
  is_deferrable boolean not null default false,
  is_initially_deferred boolean not null default false,
  primary key (table_name, constraint_name)
) on commit drop;

insert into expected_v1_critical_foreign_keys (
  table_name,
  constraint_name,
  column_names,
  referenced_schema,
  referenced_table,
  referenced_column_names
)
values
  ('roles', 'roles_company_id_fkey', array['company_id'], 'app', 'companies', array['id']),
  ('candidacies', 'candidacies_role_id_fkey', array['role_id'], 'app', 'roles', array['id']),
  ('candidacies', 'candidacies_person_id_fkey', array['person_id'], 'app', 'people', array['id']),
  (
    'candidate_state_events',
    'candidate_state_events_candidacy_role_fkey',
    array['candidacy_id', 'role_id'],
    'app',
    'candidacies',
    array['id', 'role_id']
  ),
  (
    'candidate_state_events',
    'candidate_state_events_company_role_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'messages',
    'messages_conversation_id_fkey',
    array['conversation_id', 'channel', 'provider_connection_id'],
    'app',
    'conversations',
    array['id', 'channel', 'provider_connection_id']
  ),
  (
    'messages',
    'messages_conversation_scope_fkey',
    array['conversation_id', 'company_id', 'role_id', 'candidacy_id'],
    'app',
    'conversations',
    array['id', 'company_id', 'role_id', 'candidacy_id']
  ),
  (
    'messages',
    'messages_candidacy_role_fkey',
    array['candidacy_id', 'role_id'],
    'app',
    'candidacies',
    array['id', 'role_id']
  ),
  (
    'messages',
    'messages_candidacy_person_fkey',
    array['candidacy_id', 'person_id'],
    'app',
    'candidacies',
    array['id', 'person_id']
  ),
  (
    'submissions',
    'submissions_candidacy_role_fkey',
    array['candidacy_id', 'role_id'],
    'app',
    'candidacies',
    array['id', 'role_id']
  ),
  (
    'submissions',
    'submissions_company_role_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'webhook_inbox',
    'webhook_inbox_provider_connection_fkey',
    array['provider_connection_id', 'provider'],
    'app',
    'provider_connections',
    array['id', 'provider']
  ),
  (
    'candidacies',
    'candidacies_latest_evaluation_id_fkey',
    array['latest_evaluation_id', 'id'],
    'app',
    'candidate_evaluations',
    array['id', 'candidacy_id']
  ),
  (
    'sourcing_run_results',
    'sourcing_run_results_sourcing_run_id_fkey',
    array['sourcing_run_id', 'role_id', 'strategy_version_id'],
    'app',
    'sourcing_runs',
    array['id', 'role_id', 'strategy_version_id']
  ),
  (
    'sourcing_run_results',
    'sourcing_run_results_candidacy_id_fkey',
    array['candidacy_id', 'role_id', 'person_id'],
    'app',
    'candidacies',
    array['id', 'role_id', 'person_id']
  ),
  (
    'sourcing_run_results',
    'sourcing_run_results_profile_snapshot_id_fkey',
    array['profile_snapshot_id', 'person_id'],
    'app',
    'person_profile_snapshots',
    array['id', 'person_id']
  ),
  (
    'candidate_evaluations',
    'candidate_evaluations_run_result_id_fkey',
    array['sourcing_run_result_id', 'role_id', 'person_id', 'profile_snapshot_id', 'strategy_version_id'],
    'app',
    'sourcing_run_results',
    array['id', 'role_id', 'person_id', 'profile_snapshot_id', 'strategy_version_id']
  ),
  (
    'candidate_evaluations',
    'candidate_evaluations_profile_snapshot_id_fkey',
    array['profile_snapshot_id', 'person_id'],
    'app',
    'person_profile_snapshots',
    array['id', 'person_id']
  ),
  (
    'contact_safety_checks',
    'contact_safety_checks_candidacy_id_fkey',
    array['candidacy_id', 'role_id', 'person_id'],
    'app',
    'candidacies',
    array['id', 'role_id', 'person_id']
  ),
  (
    'contact_safety_checks',
    'contact_safety_checks_company_role_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'contact_safety_checks',
    'contact_safety_checks_matched_suppression_id_fkey',
    array['matched_suppression_id', 'company_id'],
    'app',
    'company_suppressions',
    array['id', 'company_id']
  ),
  (
    'contact_safety_checks',
    'contact_safety_checks_recent_contact_message_id_fkey',
    array['recent_contact_message_id', 'company_id', 'person_id'],
    'app',
    'messages',
    array['id', 'company_id', 'person_id']
  ),
  (
    'conversations',
    'conversations_candidacy_id_fkey',
    array['candidacy_id', 'role_id'],
    'app',
    'candidacies',
    array['id', 'role_id']
  ),
  (
    'conversations',
    'conversations_campaign_id_fkey',
    array['campaign_id', 'role_id'],
    'app',
    'campaigns',
    array['id', 'role_id']
  ),
  (
    'sourcing_run_results',
    'sourcing_run_results_contact_safety_check_id_fkey',
    array['contact_safety_check_id', 'role_id', 'person_id'],
    'app',
    'contact_safety_checks',
    array['id', 'role_id', 'person_id']
  ),
  (
    'candidate_evaluations',
    'candidate_evaluations_result_candidacy_fkey',
    array['sourcing_run_result_id', 'candidacy_id'],
    'app',
    'sourcing_run_results',
    array['id', 'candidacy_id']
  ),
  (
    'criterion_evaluations',
    'criterion_evaluations_candidate_evaluation_id_fkey',
    array['candidate_evaluation_id', 'strategy_version_id'],
    'app',
    'candidate_evaluations',
    array['id', 'strategy_version_id']
  ),
  (
    'criterion_evaluations',
    'criterion_evaluations_strategy_criterion_id_fkey',
    array['strategy_criterion_id', 'strategy_version_id'],
    'app',
    'strategy_criteria',
    array['id', 'strategy_version_id']
  ),
  (
    'review_actions',
    'review_actions_sourcing_run_result_id_fkey',
    array['sourcing_run_result_id', 'candidacy_id'],
    'app',
    'sourcing_run_results',
    array['id', 'candidacy_id']
  ),
  (
    'sending_domains',
    'sending_domains_provider_mapping_id_fkey',
    array['provider_mapping_id', 'provider_connection_id'],
    'app',
    'provider_object_mappings',
    array['id', 'provider_connection_id']
  ),
  (
    'sending_inboxes',
    'sending_inboxes_provider_mapping_id_fkey',
    array['provider_mapping_id', 'provider_connection_id'],
    'app',
    'provider_object_mappings',
    array['id', 'provider_connection_id']
  ),
  (
    'campaigns',
    'campaigns_role_id_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'campaign_versions',
    'campaign_versions_campaign_id_fkey',
    array['campaign_id', 'company_id'],
    'app',
    'campaigns',
    array['id', 'company_id']
  ),
  (
    'sending_domains',
    'sending_domains_role_fkey',
    array['role_id'],
    'app',
    'roles',
    array['id']
  ),
  (
    'campaign_publication_batches',
    'campaign_publication_batches_campaign_version_fkey',
    array['campaign_version_id', 'campaign_id'],
    'app',
    'campaign_versions',
    array['id', 'campaign_id']
  ),
  (
    'campaign_memberships',
    'campaign_memberships_campaign_id_fkey',
    array['campaign_id', 'role_id'],
    'app',
    'campaigns',
    array['id', 'role_id']
  ),
  (
    'campaign_memberships',
    'campaign_memberships_campaign_version_fkey',
    array['campaign_version_id', 'campaign_id'],
    'app',
    'campaign_versions',
    array['id', 'campaign_id']
  ),
  (
    'campaign_memberships',
    'campaign_memberships_publication_batch_fkey',
    array['publication_batch_id', 'campaign_id', 'campaign_version_id'],
    'app',
    'campaign_publication_batches',
    array['id', 'campaign_id', 'campaign_version_id']
  ),
  (
    'campaign_memberships',
    'campaign_memberships_candidacy_id_fkey',
    array['candidacy_id', 'role_id', 'person_id'],
    'app',
    'candidacies',
    array['id', 'role_id', 'person_id']
  ),
  (
    'campaign_memberships',
    'campaign_memberships_selected_contact_method_id_fkey',
    array['selected_contact_method_id', 'person_id'],
    'app',
    'contact_methods',
    array['id', 'person_id']
  ),
  (
    'sequence_enrollments',
    'sequence_enrollments_campaign_membership_id_fkey',
    array[
      'campaign_membership_id',
      'candidacy_id',
      'person_id'
    ],
    'app',
    'campaign_memberships',
    array['id', 'candidacy_id', 'person_id']
  ),
  (
    'sequence_enrollments',
    'sequence_enrollments_contact_method_id_fkey',
    array['contact_method_id', 'person_id'],
    'app',
    'contact_methods',
    array['id', 'person_id']
  ),
  (
    'sequence_enrollments',
    'sequence_enrollments_provider_mapping_id_fkey',
    array['provider_mapping_id', 'provider_connection_id'],
    'app',
    'provider_object_mappings',
    array['id', 'provider_connection_id']
  ),
  (
    'sequence_step_executions',
    'sequence_step_executions_enrollment_id_fkey',
    array[
      'sequence_enrollment_id',
      'provider_connection_id',
      'channel',
      'candidacy_id'
    ],
    'app',
    'sequence_enrollments',
    array[
      'id',
      'provider_connection_id',
      'channel',
      'candidacy_id'
    ]
  ),
  (
    'sequence_step_executions',
    'sequence_step_executions_campaign_step_id_fkey',
    array['campaign_step_id', 'campaign_version_id'],
    'app',
    'campaign_steps',
    array['id', 'campaign_version_id']
  ),
  (
    'sequence_step_executions',
    'sequence_step_executions_message_id_fkey',
    array['message_id', 'provider_connection_id', 'channel', 'candidacy_id'],
    'app',
    'messages',
    array['id', 'provider_connection_id', 'channel', 'candidacy_id']
  ),
  (
    'sequence_step_executions',
    'sequence_step_executions_provider_mapping_id_fkey',
    array['provider_mapping_id', 'provider_connection_id'],
    'app',
    'provider_object_mappings',
    array['id', 'provider_connection_id']
  ),
  (
    'messages',
    'messages_provider_mapping_id_fkey',
    array['provider_mapping_id', 'provider_connection_id'],
    'app',
    'provider_object_mappings',
    array['id', 'provider_connection_id']
  ),
  (
    'messages',
    'messages_webhook_inbox_id_fkey',
    array['webhook_inbox_id', 'provider_connection_id'],
    'app',
    'webhook_inbox',
    array['id', 'provider_connection_id']
  ),
  (
    'message_delivery_events',
    'message_delivery_events_message_id_fkey',
    array['message_id', 'provider_connection_id'],
    'app',
    'messages',
    array['id', 'provider_connection_id']
  ),
  (
    'message_delivery_events',
    'message_delivery_events_webhook_inbox_id_fkey',
    array['webhook_inbox_id', 'provider_connection_id'],
    'app',
    'webhook_inbox',
    array['id', 'provider_connection_id']
  ),
  ('audit_events', 'audit_events_member_id_fkey', array['member_id'], 'app', 'members', array['id']),
  ('audit_events', 'audit_events_actor_person_id_fkey', array['actor_person_id'], 'app', 'people', array['id']),
  ('audit_events', 'audit_events_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('audit_events', 'audit_events_actor_provider_connection_id_fkey', array['actor_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('candidate_state_events', 'candidate_state_events_actor_member_id_fkey', array['actor_member_id'], 'app', 'members', array['id']),
  ('candidate_state_events', 'candidate_state_events_actor_person_id_fkey', array['actor_person_id'], 'app', 'people', array['id']),
  ('candidate_state_events', 'candidate_state_events_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('candidate_state_events', 'candidate_state_events_actor_provider_connection_id_fkey', array['actor_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('feedback_events', 'feedback_events_actor_member_id_fkey', array['actor_member_id'], 'app', 'members', array['id']),
  ('feedback_events', 'feedback_events_actor_person_id_fkey', array['actor_person_id'], 'app', 'people', array['id']),
  ('feedback_events', 'feedback_events_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('feedback_events', 'feedback_events_actor_provider_connection_id_fkey', array['actor_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('company_suppressions', 'company_suppressions_created_by_member_id_fkey', array['created_by_member_id'], 'app', 'members', array['id']),
  ('company_suppressions', 'company_suppressions_created_by_person_id_fkey', array['created_by_person_id'], 'app', 'people', array['id']),
  ('company_suppressions', 'company_suppressions_created_by_external_actor_id_fkey', array['created_by_external_actor_id'], 'app', 'external_actors', array['id']),
  ('company_suppressions', 'company_suppressions_created_by_provider_connection_id_fkey', array['created_by_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('suppression_events', 'suppression_events_actor_member_id_fkey', array['actor_member_id'], 'app', 'members', array['id']),
  ('suppression_events', 'suppression_events_actor_person_id_fkey', array['actor_person_id'], 'app', 'people', array['id']),
  ('suppression_events', 'suppression_events_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('suppression_events', 'suppression_events_actor_provider_connection_id_fkey', array['actor_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('messages', 'messages_sender_member_id_fkey', array['sender_member_id'], 'app', 'members', array['id']),
  ('messages', 'messages_sender_person_id_fkey', array['sender_person_id'], 'app', 'people', array['id']),
  ('messages', 'messages_sender_external_actor_id_fkey', array['sender_external_actor_id'], 'app', 'external_actors', array['id']),
  ('messages', 'messages_sender_contact_method_id_fkey', array['sender_contact_method_id', 'sender_person_id'], 'app', 'contact_methods', array['id', 'person_id']),
  ('messages', 'messages_sender_sending_inbox_id_fkey', array['sender_sending_inbox_id', 'company_id', 'provider_connection_id'], 'app', 'sending_inboxes', array['id', 'company_id', 'provider_connection_id']),
  ('messages', 'messages_sender_provider_connection_id_fkey', array['sender_provider_connection_id'], 'app', 'provider_connections', array['id']),
  ('message_participants', 'message_participants_member_id_fkey', array['member_id'], 'app', 'members', array['id']),
  ('message_participants', 'message_participants_person_id_fkey', array['person_id'], 'app', 'people', array['id']),
  ('message_participants', 'message_participants_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('message_participants', 'message_participants_contact_method_id_fkey', array['contact_method_id', 'person_id'], 'app', 'contact_methods', array['id', 'person_id']),
  ('message_participants', 'message_participants_sending_inbox_id_fkey', array['sending_inbox_id'], 'app', 'sending_inboxes', array['id']),
  ('reply_label_events', 'reply_label_events_ai_run_id_fkey', array['ai_run_id'], 'app', 'ai_runs', array['id']),
  ('reply_label_events', 'reply_label_events_member_id_fkey', array['member_id'], 'app', 'members', array['id']),
  ('submission_decisions', 'submission_decisions_actor_member_id_fkey', array['actor_member_id'], 'app', 'members', array['id']),
  ('submission_decisions', 'submission_decisions_actor_person_id_fkey', array['actor_person_id'], 'app', 'people', array['id']),
  ('submission_decisions', 'submission_decisions_external_actor_id_fkey', array['external_actor_id'], 'app', 'external_actors', array['id']),
  ('submission_decisions', 'submission_decisions_actor_provider_connection_id_fkey', array['actor_provider_connection_id'], 'app', 'provider_connections', array['id']);

insert into expected_v1_critical_foreign_keys (
  table_name,
  constraint_name,
  column_names,
  referenced_schema,
  referenced_table,
  referenced_column_names
)
values
  (
    'role_requests',
    'role_requests_slack_channel_id_fkey',
    array['slack_channel_id', 'company_id'],
    'app',
    'slack_channels',
    array['id', 'company_id']
  ),
  (
    'role_requests',
    'role_requests_converted_role_id_fkey',
    array['company_id', 'converted_role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'file_artifacts',
    'file_artifacts_role_id_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'imports',
    'imports_role_id_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'imports',
    'imports_file_artifact_id_fkey',
    array['file_artifact_id', 'company_id'],
    'app',
    'file_artifacts',
    array['id', 'company_id']
  ),
  (
    'imports',
    'imports_file_artifact_role_fkey',
    array['file_artifact_id', 'company_id', 'role_id'],
    'app',
    'file_artifacts',
    array['id', 'company_id', 'role_id']
  ),
  (
    'exports',
    'exports_role_id_fkey',
    array['company_id', 'role_id'],
    'app',
    'roles',
    array['company_id', 'id']
  ),
  (
    'exports',
    'exports_campaign_id_fkey',
    array['campaign_id', 'role_id', 'company_id'],
    'app',
    'campaigns',
    array['id', 'role_id', 'company_id']
  ),
  (
    'exports',
    'exports_file_artifact_id_fkey',
    array['file_artifact_id', 'company_id', 'role_id'],
    'app',
    'file_artifacts',
    array['id', 'company_id', 'role_id']
  ),
  (
    'export_rows',
    'export_rows_export_id_fkey',
    array['export_id', 'campaign_id'],
    'app',
    'exports',
    array['id', 'campaign_id']
  ),
  (
    'export_rows',
    'export_rows_campaign_membership_id_fkey',
    array['campaign_membership_id', 'campaign_id', 'candidacy_id'],
    'app',
    'campaign_memberships',
    array['id', 'campaign_id', 'candidacy_id']
  ),
  (
    'review_actions',
    'review_actions_feedback_event_id_fkey',
    array['feedback_event_id', 'candidacy_id'],
    'app',
    'feedback_events',
    array['id', 'candidacy_id']
  ),
  (
    'feedback_events',
    'feedback_events_candidacy_id_fkey',
    array['candidacy_id', 'role_id'],
    'app',
    'candidacies',
    array['id', 'role_id']
  ),
  (
    'feedback_events',
    'feedback_events_submission_id_fkey',
    array['submission_id', 'role_id', 'company_id'],
    'app',
    'submissions',
    array['id', 'role_id', 'company_id']
  ),
  (
    'enrichment_attempts',
    'enrichment_attempts_campaign_membership_id_fkey',
    array['campaign_membership_id', 'candidacy_id', 'person_id'],
    'app',
    'campaign_memberships',
    array['id', 'candidacy_id', 'person_id']
  ),
  (
    'enrichment_attempts',
    'enrichment_attempts_contact_method_id_fkey',
    array['contact_method_id', 'person_id'],
    'app',
    'contact_methods',
    array['id', 'person_id']
  ),
  (
    'message_drafts',
    'message_drafts_conversation_id_fkey',
    array['conversation_id', 'company_id', 'role_id', 'candidacy_id', 'channel'],
    'app',
    'conversations',
    array['id', 'company_id', 'role_id', 'candidacy_id', 'channel']
  ),
  (
    'message_drafts',
    'message_drafts_submission_id_fkey',
    array['submission_id', 'company_id', 'role_id', 'candidacy_id'],
    'app',
    'submissions',
    array['id', 'company_id', 'role_id', 'candidacy_id']
  ),
  (
    'message_drafts',
    'message_drafts_sent_message_id_fkey',
    array['sent_message_id', 'company_id', 'role_id', 'candidacy_id', 'channel'],
    'app',
    'messages',
    array['id', 'company_id', 'role_id', 'candidacy_id', 'channel']
  ),
  (
    'submissions',
    'submissions_source_draft_id_fkey',
    array['source_draft_id', 'company_id', 'role_id', 'candidacy_id'],
    'app',
    'message_drafts',
    array['id', 'company_id', 'role_id', 'candidacy_id']
  ),
  (
    'submission_decisions',
    'submission_decisions_feedback_event_id_fkey',
    array['feedback_event_id', 'submission_id'],
    'app',
    'feedback_events',
    array['id', 'submission_id']
  ),
  (
    'slack_installations',
    'slack_installations_provider_connection_id_fkey',
    array['provider_connection_id', 'provider'],
    'app',
    'provider_connections',
    array['id', 'provider']
  );

insert into expected_v1_critical_foreign_keys (
  table_name,
  constraint_name,
  column_names,
  referenced_schema,
  referenced_table,
  referenced_column_names,
  delete_action
)
values (
  'members',
  'members_auth_user_id_fkey',
  array['auth_user_id'],
  'auth',
  'users',
  array['id'],
  'n'
);

insert into expected_v1_critical_foreign_keys (
  table_name,
  constraint_name,
  column_names,
  referenced_schema,
  referenced_table,
  referenced_column_names,
  is_deferrable,
  is_initially_deferred
)
values
  (
    'candidacies',
    'candidacies_current_state_event_fkey',
    array['current_state_event_id', 'id'],
    'app',
    'candidate_state_events',
    array['id', 'candidacy_id'],
    true,
    true
  ),
  (
    'conversations',
    'conversations_submission_id_fkey',
    array['submission_id', 'company_id', 'role_id', 'candidacy_id'],
    'app',
    'submissions',
    array['id', 'company_id', 'role_id', 'candidacy_id'],
    true,
    true
  ),
  (
    'submissions',
    'submissions_slack_conversation_id_fkey',
    array['slack_conversation_id', 'company_id', 'role_id', 'candidacy_id'],
    'app',
    'conversations',
    array['id', 'company_id', 'role_id', 'candidacy_id'],
    true,
    true
  ),
  (
    'campaigns',
    'campaigns_current_version_fkey',
    array['current_version_id', 'id', 'company_id'],
    'app',
    'campaign_versions',
    array['id', 'campaign_id', 'company_id'],
    true,
    true
  ),
  (
    'campaigns',
    'campaigns_launched_version_fkey',
    array['launched_version_id', 'id', 'company_id'],
    'app',
    'campaign_versions',
    array['id', 'campaign_id', 'company_id'],
    true,
    true
  ),
  (
    'webhook_dedupe_keys',
    'webhook_dedupe_keys_latest_webhook_inbox_id_fkey',
    array['latest_webhook_inbox_id', 'provider_connection_id'],
    'app',
    'webhook_inbox',
    array['id', 'provider_connection_id'],
    true,
    true
  ),
  (
    'webhook_inbox',
    'webhook_inbox_dedupe_key_id_fkey',
    array['webhook_dedupe_key_id', 'provider_connection_id'],
    'app',
    'webhook_dedupe_keys',
    array['id', 'provider_connection_id'],
    true,
    true
  );

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_critical_foreign_keys as expected
    where not exists (
      select 1
      from pg_catalog.pg_constraint as foreign_key
      inner join pg_catalog.pg_class as referenced_relation
        on referenced_relation.oid = foreign_key.confrelid
      inner join pg_catalog.pg_namespace as referenced_namespace
        on referenced_namespace.oid = referenced_relation.relnamespace
      where foreign_key.conrelid =
          pg_catalog.to_regclass('app.' || expected.table_name)
        and foreign_key.conname = expected.constraint_name
        and foreign_key.contype = 'f'
        and foreign_key.convalidated
        and foreign_key.confdeltype = expected.delete_action
        and foreign_key.condeferrable = expected.is_deferrable
        and foreign_key.condeferred = expected.is_initially_deferred
        and referenced_namespace.nspname = expected.referenced_schema
        and referenced_relation.relname = expected.referenced_table
        and (
          select pg_catalog.array_agg(
            source_attribute.attname::text
            order by source_key.ordinal_position
          )
          from unnest(foreign_key.conkey) with ordinality
            as source_key(attnum, ordinal_position)
          inner join pg_catalog.pg_attribute as source_attribute
            on source_attribute.attrelid = foreign_key.conrelid
            and source_attribute.attnum = source_key.attnum
        ) = expected.column_names
        and (
          select pg_catalog.array_agg(
            referenced_attribute.attname::text
            order by referenced_key.ordinal_position
          )
          from unnest(foreign_key.confkey) with ordinality
            as referenced_key(attnum, ordinal_position)
          inner join pg_catalog.pg_attribute as referenced_attribute
            on referenced_attribute.attrelid = foreign_key.confrelid
            and referenced_attribute.attnum = referenced_key.attnum
        ) = expected.referenced_column_names
    )
  ),
  0,
  'critical identity, scope, actor, projection, and callback foreign keys match the accepted actions and shapes'
);

create temporary table expected_v1_critical_indexes (
  table_name text not null,
  index_name text primary key,
  key_columns text[] not null,
  is_unique boolean not null,
  is_partial boolean not null
) on commit drop;

insert into expected_v1_critical_indexes (
  table_name,
  index_name,
  key_columns,
  is_unique,
  is_partial
)
values
  ('candidacies', 'candidacies_ready_pool_idx', array['role_id', 'updated_at'], false, true),
  ('candidacies', 'candidacies_role_state_updated_idx', array['role_id', 'current_pipeline_state', 'updated_at'], false, false),
  ('campaign_memberships', 'campaign_memberships_id_campaign_candidacy_key', array['id', 'campaign_id', 'candidacy_id'], true, false),
  ('campaign_memberships', 'campaign_memberships_id_candidacy_person_key', array['id', 'candidacy_id', 'person_id'], true, false),
  ('campaigns', 'campaigns_id_role_company_key', array['id', 'role_id', 'company_id'], true, false),
  ('company_suppressions', 'company_suppressions_company_person_key', array['company_id', 'person_id'], true, true),
  ('conversations', 'conversations_id_draft_scope_key', array['id', 'company_id', 'role_id', 'candidacy_id', 'channel'], true, false),
  ('exports', 'exports_id_campaign_key', array['id', 'campaign_id'], true, false),
  ('feedback_events', 'feedback_events_id_candidacy_key', array['id', 'candidacy_id'], true, false),
  ('feedback_events', 'feedback_events_id_submission_key', array['id', 'submission_id'], true, false),
  ('file_artifacts', 'file_artifacts_id_company_key', array['id', 'company_id'], true, false),
  ('file_artifacts', 'file_artifacts_id_company_role_key', array['id', 'company_id', 'role_id'], true, false),
  ('message_drafts', 'message_drafts_id_scope_key', array['id', 'company_id', 'role_id', 'candidacy_id'], true, false),
  ('messages', 'messages_company_person_sent_idx', array['company_id', 'person_id', 'sent_at'], false, true),
  ('messages', 'messages_conversation_occurred_idx', array['conversation_id', 'occurred_at', 'id'], false, false),
  ('messages', 'messages_id_draft_scope_key', array['id', 'company_id', 'role_id', 'candidacy_id', 'channel'], true, false),
  ('operator_tasks', 'operator_tasks_active_dedupe_key', array['dedupe_key'], true, true),
  ('outbox_events', 'outbox_events_dispatch_idx', array['status', 'available_at', 'created_at'], false, false),
  ('outbox_events', 'outbox_events_status_first_eligible_idx', array['status', 'first_eligible_at'], false, false),
  ('person_identifiers', 'person_identifiers_one_primary_idx', array['person_id', 'kind'], true, true),
  ('review_actions', 'review_actions_one_terminal_idx', array['sourcing_run_result_id'], true, true),
  ('roles', 'roles_status_updated_idx', array['status', 'updated_at'], false, false),
  ('sourcing_runs', 'sourcing_runs_one_active_search_idx', array['role_id'], true, true),
  ('submissions', 'submissions_one_open_post_idx', array['candidacy_id'], true, true),
  ('submissions', 'submissions_pending_posted_idx', array['role_id', 'posted_at'], false, true),
  ('submissions', 'submissions_id_scope_key', array['id', 'company_id', 'role_id', 'candidacy_id'], true, false),
  ('webhook_inbox', 'webhook_inbox_status_next_attempt_idx', array['status', 'next_attempt_at'], false, false);

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_critical_indexes as expected
    where not exists (
      select 1
      from pg_catalog.pg_index as index_record
      inner join pg_catalog.pg_class as index_relation
        on index_relation.oid = index_record.indexrelid
      where index_record.indrelid =
          pg_catalog.to_regclass('app.' || expected.table_name)
        and index_relation.relname = expected.index_name
        and index_record.indisvalid
        and index_record.indisready
        and index_record.indisunique = expected.is_unique
        and (index_record.indpred is not null) = expected.is_partial
        and (
          select pg_catalog.array_agg(
            key_attribute.attname::text
            order by index_key.ordinal_position
          )
          from unnest(index_record.indkey::smallint[]) with ordinality
            as index_key(attnum, ordinal_position)
          inner join pg_catalog.pg_attribute as key_attribute
            on key_attribute.attrelid = index_record.indrelid
            and key_attribute.attnum = index_key.attnum
          where index_key.ordinal_position <= index_record.indnkeyatts
        ) = expected.key_columns
    )
  ),
  0,
  'critical queues, uniqueness guards, safety lookups, and history indexes match the accepted shapes'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    where attribute.attrelid = 'app.export_rows'::pg_catalog.regclass
      and attribute.attname = 'campaign_id'
      and attribute.atttypid = 'uuid'::pg_catalog.regtype
      and attribute.attnotnull
  )
  and exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_attrdef as default_value
      on default_value.adrelid = attribute.attrelid
      and default_value.adnum = attribute.attnum
    where attribute.attrelid = 'app.slack_installations'::pg_catalog.regclass
      and attribute.attname = 'provider'
      and attribute.atttypid = 'text'::pg_catalog.regtype
      and attribute.attnotnull
      and pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid) =
        '''slack''::text'
  )
  and exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.conversations'::pg_catalog.regclass
      and constraint_row.conname = 'conversations_submission_scope_check'
      and constraint_row.contype = 'c'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%candidacy_id IS NOT NULL%'
  ),
  'export and Slack ownership columns and submitted-conversation scope are exact'
);

select ok(
  exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_attrdef as default_value
      on default_value.adrelid = attribute.attrelid
      and default_value.adnum = attribute.attnum
    where attribute.attrelid = 'app.outbox_events'::pg_catalog.regclass
      and attribute.attname = 'first_eligible_at'
      and attribute.attnotnull
      and pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid) =
        'transaction_timestamp()'
  )
  and exists (
    select 1
    from pg_catalog.pg_attribute as attribute
    inner join pg_catalog.pg_attrdef as default_value
      on default_value.adrelid = attribute.attrelid
      and default_value.adnum = attribute.attnum
    where attribute.attrelid = 'app.outbox_events'::pg_catalog.regclass
      and attribute.attname = 'available_at'
      and attribute.attnotnull
      and pg_catalog.pg_get_expr(default_value.adbin, default_value.adrelid) =
        'transaction_timestamp()'
  )
  and exists (
    select 1
    from pg_catalog.pg_constraint as constraint_row
    where constraint_row.conrelid = 'app.outbox_events'::pg_catalog.regclass
      and constraint_row.conname = 'outbox_events_eligibility_check'
      and constraint_row.contype = 'c'
      and constraint_row.convalidated
      and pg_catalog.pg_get_constraintdef(constraint_row.oid)
        like '%first_eligible_at <= available_at%'
  ),
  'the outbox preserves a non-null first-eligible age anchor distinct from retry availability'
);

create temporary table expected_v1_guard_functions (
  signature text primary key
) on commit drop;

insert into expected_v1_guard_functions (signature)
values
  ('private.enforce_message_draft_lifecycle()'),
  ('private.guard_enrichment_attempt()'),
  ('private.guard_enrichment_batch_fields()'),
  ('private.protect_ai_prompt_version()'),
  ('private.protect_heyreach_export_artifact()'),
  ('private.protect_job_description_version()'),
  ('private.protect_outbox_event_intent()'),
  ('private.protect_person_profile_snapshot()'),
  ('private.protect_role_brain_change_proposal()'),
  ('private.reject_immutable_product_row()');

select is(
  (
    select pg_catalog.count(*)::integer
    from expected_v1_guard_functions as expected
    where not exists (
      select 1
      from pg_catalog.pg_proc as function_row
      inner join pg_catalog.pg_language as language
        on language.oid = function_row.prolang
      where function_row.oid = pg_catalog.to_regprocedure(expected.signature)
        and function_row.proowner = 'provena_migrator'::pg_catalog.regrole
        and function_row.prorettype = 'trigger'::pg_catalog.regtype
        and not function_row.prosecdef
        and function_row.proconfig = array['search_path=""']::text[]
        and language.lanname = 'plpgsql'
        and not exists (
          select 1
          from unnest(
            array[
              'anon',
              'authenticated',
              'service_role',
              'authenticator',
              'provena_web',
              'provena_worker',
              'provena_backup'
            ]
          ) as role_names(role_name)
          where pg_catalog.has_function_privilege(
            role_names.role_name,
            function_row.oid,
            'EXECUTE'
          )
        )
        and not exists (
          select 1
          from pg_catalog.aclexplode(
            coalesce(
              function_row.proacl,
              pg_catalog.acldefault('f', function_row.proowner)
            )
          ) as privilege
          where privilege.grantee = 0
        )
    )
  ),
  0,
  'all eleven product-row guards are owner-controlled and unavailable to runtime roles'
);

create temporary table expected_v1_immutable_tables (
  table_name text primary key
) on commit drop;

insert into expected_v1_immutable_tables (table_name)
values
  ('ai_run_sources'),
  ('audit_events'),
  ('autonomous_sourcing_briefs'),
  ('autonomous_sourcing_cycle_role_personas'),
  ('autonomous_sourcing_learning_dismissals'),
  ('autonomous_sourcing_learning_examples'),
  ('autonomous_sourcing_learning_line_decisions'),
  ('autonomous_sourcing_learning_lines'),
  ('autonomous_sourcing_learning_run_decisions'),
  ('autonomous_sourcing_learning_versions'),
  ('autonomous_sourcing_persona_run_uncovered_companies'),
  ('autonomous_sourcing_persona_upkeep_personas'),
  ('autonomous_sourcing_persona_upkeeps'),
  ('autonomous_sourcing_persona_versions'),
  ('autonomous_sourcing_policy_changes'),
  ('autonomous_sourcing_policy_versions'),
  ('autonomous_sourcing_replay_training_decisions'),
  ('autonomous_sourcing_review_decisions'),
  ('autonomous_sourcing_role_brain_suggestion_evidence'),
  ('autonomous_sourcing_role_persona_actions'),
  ('autonomous_sourcing_role_persona_companies'),
  ('autonomous_sourcing_role_persona_versions'),
  ('campaign_steps'),
  ('campaign_versions'),
  ('candidate_evaluations'),
  ('candidate_state_events'),
  ('company_brain_items'),
  ('company_brain_sources'),
  ('company_brain_versions'),
  ('company_data_use_policies'),
  ('context_brain_items'),
  ('context_brain_sections'),
  ('criterion_evaluations'),
  ('criterion_verdict_corrections'),
  ('export_rows'),
  ('exports'),
  ('feedback_events'),
  ('intake_transcripts'),
  ('market_company_function_headcount_points'),
  ('market_company_headcount_points'),
  ('market_company_open_jobs_points'),
  ('market_funding_rounds'),
  ('market_signal_changes'),
  ('message_delivery_events'),
  ('message_revisions'),
  ('message_draft_sources'),
  ('operator_activity_intervals'),
  ('reply_label_event_notes'),
  ('reply_label_events'),
  ('review_actions'),
  ('role_brain_approvals'),
  ('role_brain_change_proposal_evidence'),
  ('role_brain_item_evidence'),
  ('role_brain_items'),
  ('role_brain_versions'),
  ('role_target_events'),
  ('role_target_recommendation_sets'),
  ('role_target_recommendations'),
  ('strategy_approvals'),
  ('strategy_criteria'),
  ('strategy_feedback_review_inputs'),
  ('strategy_versions'),
  ('sending_history_corrections'),
  ('slack_thread_events'),
  ('sourcing_sample_labels'),
  ('submission_decisions'),
  ('submission_decision_corrections'),
  ('submission_slack_transcript_chunks'),
  ('submission_transcript_messages'),
  ('suppression_events'),
  ('talent_intelligence_policy_changes'),
  ('talent_intelligence_policy_versions'),
  ('training_dataset_releases'),
  ('transcript_lines'),
  ('triage_edge_cases');

create temporary table expected_v1_custom_guard_triggers (
  table_name text primary key,
  trigger_name text not null unique,
  function_signature text not null unique,
  trigger_type integer not null
) on commit drop;

insert into expected_v1_custom_guard_triggers (
  table_name,
  trigger_name,
  function_signature,
  trigger_type
)
values
  (
    'ai_prompt_versions',
    'ai_prompt_versions_immutable',
    'private.protect_ai_prompt_version()',
    27
  ),
  (
    'campaign_publication_batches',
    'campaign_publication_batches_immutable',
    'private.guard_enrichment_batch_fields()',
    27
  ),
  (
    'enrichment_attempts',
    'enrichment_attempt_immutable',
    'private.guard_enrichment_attempt()',
    27
  ),
  (
    'file_artifacts',
    'file_artifacts_heyreach_immutable',
    'private.protect_heyreach_export_artifact()',
    27
  ),
  (
    'job_description_versions',
    'job_description_versions_immutable',
    'private.protect_job_description_version()',
    27
  ),
  (
    'message_drafts',
    'message_drafts_sent_lifecycle_guard',
    'private.enforce_message_draft_lifecycle()',
    27
  ),
  (
    'outbox_events',
    'outbox_events_intent_immutable',
    'private.protect_outbox_event_intent()',
    19
  ),
  (
    'person_profile_snapshots',
    'person_profile_snapshots_immutable',
    'private.protect_person_profile_snapshot()',
    27
  ),
  (
    'role_brain_change_proposals',
    'role_brain_change_proposals_protected',
    'private.protect_role_brain_change_proposal()',
    27
  );

select is(
  (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'function', pg_catalog.format(
          '%I.%I()',
          function_namespace.nspname,
          function_row.proname
        ),
        'table', relation.relname,
        'trigger', trigger_row.tgname,
        'type', trigger_row.tgtype::integer
      )
      order by relation.relname collate pg_catalog."C"
    )
    from pg_catalog.pg_trigger as trigger_row
    inner join pg_catalog.pg_class as relation
      on relation.oid = trigger_row.tgrelid
    inner join pg_catalog.pg_namespace as namespace
      on namespace.oid = relation.relnamespace
    inner join pg_catalog.pg_proc as function_row
      on function_row.oid = trigger_row.tgfoid
    inner join pg_catalog.pg_namespace as function_namespace
      on function_namespace.oid = function_row.pronamespace
    where namespace.nspname = 'app'
      and not trigger_row.tgisinternal
      and trigger_row.tgfoid in (
        select pg_catalog.to_regprocedure(expected.signature)
        from expected_v1_guard_functions as expected
      )
  ),
  (
    select pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'function', expected.function_signature,
        'table', expected.table_name,
        'trigger', expected.trigger_name,
        'type', expected.trigger_type
      )
      order by expected.table_name collate pg_catalog."C"
    )
    from (
      select
        immutable.table_name,
        immutable.table_name || '_immutable' as trigger_name,
        'private.reject_immutable_product_row()' as function_signature,
        27 as trigger_type
      from expected_v1_immutable_tables as immutable
      union all
      select
        custom.table_name,
        custom.trigger_name,
        custom.function_signature,
        custom.trigger_type
      from expected_v1_custom_guard_triggers as custom
    ) as expected
  ),
  -- Composed from the expected list rather than typed: the figure describes
  -- the list the assertion compares, so it cannot drift from it.
  'exactly '
    || (select pg_catalog.count(*) from expected_v1_immutable_tables)
    || ' generic immutable guards and the eleven accepted custom guards are installed'
);

set role provena_migrator;

select throws_ok(
  $invalid_actor$
    insert into app.audit_events (
      action,
      resource_type,
      actor_kind,
      occurred_at
    )
    values (
      'pgtap.invalid-actor',
      'pgtap',
      'member',
      pg_catalog.transaction_timestamp()
    )
  $invalid_actor$,
  '23514',
  'new row for relation "audit_events" violates check constraint "audit_events_actor_check"',
  'actor-kind checks reject missing or contradictory actor references'
);

select throws_ok(
  $invalid_outbox_age$
    insert into app.outbox_events (
      aggregate_type,
      aggregate_id,
      event_type,
      payload_json,
      payload_schema_version,
      idempotency_key,
      correlation_id,
      first_eligible_at,
      available_at
    )
    values (
      'pgtap',
      pg_catalog.gen_random_uuid(),
      'pgtap.invalid-outbox-age',
      '{}'::jsonb,
      1,
      'pgtap.invalid-outbox-age',
      pg_catalog.gen_random_uuid(),
      pg_catalog.transaction_timestamp() + interval '1 hour',
      pg_catalog.transaction_timestamp()
    )
  $invalid_outbox_age$,
  '23514',
  'new row for relation "outbox_events" violates check constraint "outbox_events_eligibility_check"',
  'outbox retry availability cannot precede the durable first-eligible age anchor'
);

select throws_ok(
  $invalid_outbox_publish$
    insert into app.outbox_events (
      aggregate_type,
      aggregate_id,
      event_type,
      payload_json,
      payload_schema_version,
      idempotency_key,
      correlation_id,
      status
    )
    values (
      'pgtap',
      '00000000-0000-4000-8000-000000000111',
      'pgtap.invalid-outbox-publish',
      '{}'::jsonb,
      1,
      'pgtap.invalid-outbox-publish',
      '00000000-0000-4000-8000-000000000112',
      'succeeded'
    )
  $invalid_outbox_publish$,
  '23514',
  'new row for relation "outbox_events" violates check constraint "outbox_events_published_check"',
  'a succeeded outbox event requires its publication timestamp'
);

select throws_ok(
  $invalid_terminal_claim$
    insert into app.outbox_events (
      aggregate_type,
      aggregate_id,
      event_type,
      payload_json,
      payload_schema_version,
      idempotency_key,
      correlation_id,
      status,
      claimed_by,
      claim_token,
      lease_expires_at
    )
    values (
      'pgtap',
      '00000000-0000-4000-8000-000000000113',
      'pgtap.invalid-terminal-claim',
      '{}'::jsonb,
      1,
      'pgtap.invalid-terminal-claim',
      '00000000-0000-4000-8000-000000000114',
      'failed',
      'pgtap-worker',
      '00000000-0000-4000-8000-000000000115',
      pg_catalog.transaction_timestamp() + interval '1 minute'
    )
  $invalid_terminal_claim$,
  '23514',
  'new row for relation "outbox_events" violates check constraint "outbox_events_terminal_claim_check"',
  'a terminal outbox event cannot retain a worker claim'
);

insert into app.members (id, email, display_name)
values (
  '00000000-0000-4000-8000-000000000101',
  'pgtap-v1-baseline@example.test',
  'pgTAP V1 baseline'
);

insert into app.companies (id, name, slug, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000102',
  'pgTAP V1 baseline',
  'pgtap-v1-baseline',
  '00000000-0000-4000-8000-000000000101'
);

insert into app.roles (id, company_id, title, created_by_member_id)
values (
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000102',
  'pgTAP V1 baseline role',
  '00000000-0000-4000-8000-000000000101'
);

insert into app.job_description_versions (
  id,
  role_id,
  version_number,
  source_kind,
  pasted_text,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000000104',
  '00000000-0000-4000-8000-000000000103',
  1,
  'pasted_text',
  'Original pgTAP source',
  '00000000-0000-4000-8000-000000000101'
);

select throws_ok(
  $immutable_job_description_source$
    update app.job_description_versions
    set pasted_text = 'Changed pgTAP source'
    where id = '00000000-0000-4000-8000-000000000104'
  $immutable_job_description_source$,
  '55000',
  'job description version source fields are immutable',
  'a pending job-description version still freezes its source identity'
);

select throws_ok(
  $incomplete_job_description_success$
    update app.job_description_versions
    set fetch_status = 'succeeded'
    where id = '00000000-0000-4000-8000-000000000104'
  $incomplete_job_description_success$,
  '23514',
  'new row for relation "job_description_versions" violates check constraint "job_description_versions_fetch_result_check"',
  'job-description success requires effective text, checksum, fetch time, and no error'
);

select lives_ok(
  $finalize_job_description$
    update app.job_description_versions
    set
      extracted_text = 'Extracted pgTAP text',
      effective_text = 'Effective pgTAP text',
      fetch_status = 'succeeded',
      fetched_at = pg_catalog.transaction_timestamp(),
      content_checksum = 'sha256:pgtap-v1-baseline'
    where id = '00000000-0000-4000-8000-000000000104'
  $finalize_job_description$,
  'a complete pending job-description version may finalize exactly once'
);

select throws_ok(
  $immutable_finalized_job_description$
    update app.job_description_versions
    set effective_text = 'Changed finalized pgTAP text'
    where id = '00000000-0000-4000-8000-000000000104'
  $immutable_finalized_job_description$,
  '55000',
  'finalized job description versions are immutable',
  'a finalized job-description version rejects further mutation'
);

insert into app.ai_prompt_versions (
  id,
  capability,
  version_number,
  provider,
  model_default,
  prompt_template,
  output_schema_json,
  schema_hash
)
values (
  '00000000-0000-4000-8000-000000000105',
  'pgtap-v1-baseline',
  1,
  'pgtap-provider',
  'pgtap-model',
  'Original pgTAP prompt',
  '{"type":"object"}'::jsonb,
  'sha256:pgtap-schema'
);

select lives_ok(
  $activate_ai_prompt$
    update app.ai_prompt_versions
    set activated_at = pg_catalog.transaction_timestamp()
    where id = '00000000-0000-4000-8000-000000000105'
  $activate_ai_prompt$,
  'an inactive AI prompt version may activate once'
);

select lives_ok(
  $retire_ai_prompt$
    update app.ai_prompt_versions
    set retired_at = pg_catalog.transaction_timestamp()
    where id = '00000000-0000-4000-8000-000000000105'
  $retire_ai_prompt$,
  'an active AI prompt version may retire once'
);

select throws_ok(
  $immutable_ai_prompt_content$
    update app.ai_prompt_versions
    set prompt_template = 'Changed pgTAP prompt'
    where id = '00000000-0000-4000-8000-000000000105'
  $immutable_ai_prompt_content$,
  '55000',
  'AI prompt version content is immutable',
  'AI prompt version content rejects mutation'
);

select throws_ok(
  $reverse_ai_prompt_retirement$
    update app.ai_prompt_versions
    set retired_at = null
    where id = '00000000-0000-4000-8000-000000000105'
  $reverse_ai_prompt_retirement$,
  '55000',
  'AI prompt lifecycle timestamps are one-way',
  'AI prompt retirement cannot be reversed'
);

insert into app.outbox_events (
  id,
  aggregate_type,
  aggregate_id,
  event_type,
  payload_json,
  payload_schema_version,
  idempotency_key,
  correlation_id
)
values (
  '00000000-0000-4000-8000-000000000106',
  'pgtap',
  '00000000-0000-4000-8000-000000000107',
  'pgtap.v1-baseline',
  '{}'::jsonb,
  1,
  'pgtap.v1-baseline.outbox-intent',
  '00000000-0000-4000-8000-000000000108'
);

select lives_ok(
  $reschedule_outbox_retry$
    update app.outbox_events
    set available_at = available_at + interval '1 minute'
    where id = '00000000-0000-4000-8000-000000000106'
  $reschedule_outbox_retry$,
  'outbox retry availability may move without rewriting event intent'
);

select throws_ok(
  $rewrite_outbox_age_anchor$
    update app.outbox_events
    set first_eligible_at = first_eligible_at + interval '30 seconds'
    where id = '00000000-0000-4000-8000-000000000106'
  $rewrite_outbox_age_anchor$,
  '55000',
  'outbox intent and first eligibility are immutable',
  'outbox retry scheduling cannot rewrite the durable age anchor'
);

insert into app.provider_connections (
  id,
  provider,
  scope_type,
  scope_key,
  display_name,
  config_json,
  capabilities_json,
  created_by_member_id
)
values (
  '00000000-0000-4000-8000-000000000201',
  'slack',
  'global',
  'global',
  'pgTAP V1 baseline Slack',
  '{}'::jsonb,
  '{}'::jsonb,
  '00000000-0000-4000-8000-000000000101'
);

insert into app.people (id, full_name)
values (
  '00000000-0000-4000-8000-000000000202',
  'pgTAP V1 baseline candidate'
);

insert into app.candidacies (
  id,
  role_id,
  person_id,
  current_state_event_id,
  surfaced_at
)
values (
  '00000000-0000-4000-8000-000000000203',
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000202',
  '00000000-0000-4000-8000-000000000204',
  pg_catalog.transaction_timestamp()
);

insert into app.candidate_state_events (
  id,
  candidacy_id,
  sequence_number,
  role_id,
  company_id,
  to_state,
  actor_kind,
  source_type,
  occurred_at
)
values (
  '00000000-0000-4000-8000-000000000204',
  '00000000-0000-4000-8000-000000000203',
  1,
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000102',
  'surfaced',
  'system',
  'pgtap-v1-baseline',
  pg_catalog.transaction_timestamp()
);

insert into app.conversations (
  id,
  company_id,
  role_id,
  candidacy_id,
  channel,
  provider_connection_id
)
values (
  '00000000-0000-4000-8000-000000000205',
  '00000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000203',
  'slack',
  '00000000-0000-4000-8000-000000000201'
);

insert into app.messages (
  id,
  conversation_id,
  company_id,
  role_id,
  candidacy_id,
  person_id,
  channel,
  direction,
  sender_actor_kind,
  body_text,
  provider_connection_id,
  delivery_status,
  occurred_at
)
values (
  '00000000-0000-4000-8000-000000000206',
  '00000000-0000-4000-8000-000000000205',
  '00000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000103',
  '00000000-0000-4000-8000-000000000203',
  '00000000-0000-4000-8000-000000000202',
  'slack',
  'internal',
  'system',
  'Sent pgTAP message',
  '00000000-0000-4000-8000-000000000201',
  'sent',
  pg_catalog.transaction_timestamp()
);

insert into app.message_drafts (
  id,
  kind,
  company_id,
  role_id,
  candidacy_id,
  conversation_id,
  channel,
  body_text,
  status,
  created_by_actor_kind,
  created_by_member_id,
  sent_message_id
)
values
  (
    '00000000-0000-4000-8000-000000000207',
    'candidate_reply',
    '00000000-0000-4000-8000-000000000102',
    '00000000-0000-4000-8000-000000000103',
    '00000000-0000-4000-8000-000000000203',
    '00000000-0000-4000-8000-000000000205',
    'slack',
    'Sent pgTAP draft',
    'sent',
    'member',
    '00000000-0000-4000-8000-000000000101',
    '00000000-0000-4000-8000-000000000206'
  ),
  (
    '00000000-0000-4000-8000-000000000208',
    'candidate_reply',
    '00000000-0000-4000-8000-000000000102',
    '00000000-0000-4000-8000-000000000103',
    '00000000-0000-4000-8000-000000000203',
    '00000000-0000-4000-8000-000000000205',
    'slack',
    'Editable pgTAP draft',
    'suggested',
    'member',
    '00000000-0000-4000-8000-000000000101',
    null
  );

select lives_ok(
  $edit_unsent_message_draft$
    update app.message_drafts
    set body_text = 'Edited unsent pgTAP draft'
    where id = '00000000-0000-4000-8000-000000000208'
  $edit_unsent_message_draft$,
  'an unsent message draft remains editable'
);

select throws_ok(
  $edit_sent_message_draft$
    update app.message_drafts
    set body_text = 'Rewritten sent pgTAP draft'
    where id = '00000000-0000-4000-8000-000000000207'
  $edit_sent_message_draft$,
  '55000',
  'sent message drafts cannot be updated or deleted',
  'a sent message draft rejects UPDATE'
);

select throws_ok(
  $delete_sent_message_draft$
    delete from app.message_drafts
    where id = '00000000-0000-4000-8000-000000000207'
  $delete_sent_message_draft$,
  '55000',
  'sent message drafts cannot be updated or deleted',
  'a sent message draft rejects DELETE'
);

insert into app.audit_events (
  action,
  resource_type,
  actor_kind,
  occurred_at
)
values (
  'pgtap.immutable-product-row',
  'pgtap',
  'system',
  pg_catalog.transaction_timestamp()
);

select throws_ok(
  $immutable_update$
    update app.audit_events
    set action = 'pgtap.changed'
    where action = 'pgtap.immutable-product-row'
  $immutable_update$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'an immutable history row rejects UPDATE'
);

select throws_ok(
  $immutable_delete$
    delete from app.audit_events
    where action = 'pgtap.immutable-product-row'
  $immutable_delete$,
  '55000',
  'immutable product history rows cannot be updated or deleted',
  'an immutable history row rejects DELETE'
);

reset role;

select * from finish();

rollback;
