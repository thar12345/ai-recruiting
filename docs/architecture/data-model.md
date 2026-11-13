# Data model

Product tables live in schema `app`. Protected functions live in schema
`private`. `supabase/migrations/` is the only DDL authority.
`packages/database/prisma/schema.prisma` is a read-only projection made by
introspection. Access rules are in [database-access.md](database-access.md).

## Entity map

Notation: `a -> b` is a foreign key. Status columns are in bold. Most
vocabularies are Postgres enums created in
`supabase/migrations/20260830020852_create_v1_product_schema_baseline.sql`.
Newer vocabularies are `text` with a named check constraint.

### Identity, access and tenancy

| Table                                                                                      | Purpose and key foreign keys                                                                    | Status                                     |
| ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `members`                                                                                  | Staff allowlist. `auth_user_id -> auth.users`.                                                  | **status** active, revoked                 |
| `external_actors`                                                                          | Slack users and similar. `provider_connection_id`.                                              | none                                       |
| `companies`                                                                                | Client companies. `slug`, `primary_domain`, `time_zone`.                                        | **status** active, archived                |
| `company_data_use_policies`                                                                | Append-only training-use policy. `company_id`, `recorded_by_member_id`.                         | **training_use** allowed, denied, unknown  |
| `company_logos`                                                                            | At most one uploaded raster logo per Company. `company_id` primary key.                         | `lock_version`                             |
| `roles`                                                                                    | A hiring Role. `company_id`, `assigned_member_id`, `current_job_description_id`.                | **status** draft, active, paused, archived |
| `role_requests`                                                                            | Slack-noticed role requests.                                                                    | **status** noticed, converted, dismissed   |
| `job_description_versions`, `intake_transcripts`, `transcript_lines`, `role_target_events` | Append-only Role inputs. `role_id`.                                                             | `fetch_status` on JD versions              |
| `file_artifacts`, `imports`, `exports`                                                     | File and CSV bookkeeping. `company_id`, `role_id`. `import_rows` hold a LinkedIn import's URLs. | `status`                                   |

### Company Brain and Role Brain

| Table                                                                                            | Purpose and key foreign keys                                                                      | Status                                                                                     |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `company_brains` -> `company_brain_versions` -> `company_brain_items` -> `company_brain_sources` | One Brain per Company. Versions are append-only. `current_version_id`.                            | version `source` ai, human_edit, import                                                    |
| `role_brains` -> `role_brain_versions` -> `role_brain_items` -> `role_brain_item_evidence`       | Pointers `current_version_id`, `latest_approved_version_id`. Evidence links `transcript_line_id`. | version `source`                                                                           |
| `role_brain_approvals`                                                                           | One row per approved version.                                                                     | none                                                                                       |
| `role_brain_change_sets` -> `role_brain_change_proposals`                                        | Weekly diff review.                                                                               | set **status** pending to dead_lettered; proposal **decision** pending, accepted, rejected |
| `company_profile_facts`                                                                          | Per-Company facts.                                                                                | none                                                                                       |

### Sourcing

| Table                                                                          | Purpose and key foreign keys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Status                                                 |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `strategies`                                                                   | A sourcing thread. `role_id`, `current_version_id`, `latest_approved_version_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                        | `archived_at`, `lock_version`                          |
| `strategy_versions`, `strategy_criteria`, `strategy_approvals`                 | Append-only spec versions and approvals. `role_brain_version_id`, `company_brain_version_id`. A version may carry `prompt_text` and `query_plan_json`, a copy of `spec.queryPlan` that the run door and the page claim read.                                                                                                                                                                                                                                                                                             | version `source`                                       |
| `sourcing_chat_turns`                                                          | One chat turn of kind message or analysis, or a `system` turn that records a run lifecycle entry and has no member message, AI run or job. `base_version_id`, `result_version_id`, `ai_run_id`, `job_run_id`, `analysis_json`, `turn_intent`, `envelope_version`, `components_json`, `cost_micro_usd`. A system turn also names its run in `system_run_id` and carries a digest of its components, unique per run, so a replayed lifecycle entry records once; no door that reads the conversation counts a system turn. | **status** pending to dead_lettered or cancelled       |
| `sourcing_strategy_analysis_suggestions`                                       | One suggestion of an analysis turn: kind, change, grounded companies. `turn_id`, `strategy_id`, `role_id`, `applied_version_id`.                                                                                                                                                                                                                                                                                                                                                                                         | **status** pending, dismissed or applied               |
| `sourcing_runs`                                                                | One scan, from `crust_search`, `exa_search` or an import. `[strategy_version_id, strategy_id]`, `job_run_id`, `parent_run_id`. An Exa run carries `cost_cap_micro_usd` and `query_variant_cap`, and every run `cost_micro_usd`.                                                                                                                                                                                                                                                                                          | **status** `run_status`; `stop_reason`; `lineage_kind` |
| `sourcing_run_pages`, `sourcing_judgement_batches`, `sourcing_rescore_batches` | Fenced page and batch work. `sourcing_run_id`. A page has `cost_micro_usd` and `suppressed_before_storage_count`; an Exa page is one query variant.                                                                                                                                                                                                                                                                                                                                                                      | page **status** claimed to ambiguous                   |
| `sourcing_run_results`                                                         | One row per person per run. `person_id`, `candidacy_id`, `profile_snapshot_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                          | **eligibility**, **review_disposition**, **band**      |
| `sourcing_label_samples`                                                       | One calibration sample per result. `sourcing_run_result_id` provenance key, `profile_snapshot_id`.                                                                                                                                                                                                                                                                                                                                                                                                                       | `sample_kind`, `retain_until`, `labelled_at`           |
| `sourcing_sample_labels`                                                       | A Member's calibration label on a sample: one row per judgement criterion plus one overall row. `[sample_id, strategy_version_id]`, `[strategy_criterion_id, strategy_version_id]`, `actor_member_id`. Immutable.                                                                                                                                                                                                                                                                                                        | none                                                   |
| `candidate_evaluations`, `criterion_evaluations`                               | Append-only evaluation evidence. `ai_run_id`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | none                                                   |
| `criterion_verdict_corrections`                                                | A Member's disagreement with one judged criterion, stored with the decision it was made on. `[criterion_evaluation_id, candidate_evaluation_id]`, `[review_action_id, actor_member_id]`. Immutable.                                                                                                                                                                                                                                                                                                                      | none                                                   |
| `company_facts`, `company_headcount_history`, `company_funding_rounds`         | Keyed by `(provider, provider_company_id)`, where the id is the provider's own text id, not a Company foreign key. Exa rows carry a snapshot only.                                                                                                                                                                                                                                                                                                                                                                       | `history_status`                                       |

### Candidates and contact

| Table                                                                           | Purpose and key foreign keys                                                                                            | Status                                      |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `people`, `person_identifiers`, `person_profile_snapshots`, `person_highlights` | Canonical person, identifiers, immutable profile snapshots. A snapshot's `provider` is `crust`, `exa` or `import`.      | none                                        |
| `candidacies`                                                                   | A person on a Role. Unique `(role_id, person_id)`. `lock_version`.                                                      | **current_pipeline_state**                  |
| `candidate_state_events`                                                        | Append-only history with a per-candidacy `sequence_number`.                                                             | none                                        |
| `review_actions`, `review_bulk_operations`                                      | Approve and reject decisions. `sourcing_run_result_id`. `decision_context_json` holds the list the Member decided from. | `action` approve, reject, skip              |
| `feedback_events`                                                               | Learning signals such as approval and rejection reasons, client pass, regenerate complaints.                            | `kind`                                      |
| `contact_methods`, `enrichment_attempts`, `enrichment_work_items`               | Verified contacts and the enrichment ledger.                                                                            | `verification_status`, work item **status** |
| `enrichment_policy`, `enrichment_call_gate`, `exa_rate_gate`                    | Singletons. `exa_rate_gate` spaces Exa admissions and holds them back after a Retry-After.                              | none                                        |

### Suppression and contact safety

| Table                                                               | Purpose                                                                           |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `company_suppressions` and `company_suppression_identifiers`        | Per-Company do-not-contact. Identifiers store normalized values and `value_hmac`. |
| `suppression_events`                                                | Added, identifier_added, revoked, reactivated.                                    |
| `contact_safety_subjects`, `contact_safety_checks`                  | Lock rows and check receipts for phases surface, publish, send.                   |
| `triggered_suppression_applications`, `contact_bounce_applications` | Webhook-driven applications.                                                      |

### Campaigns, sequences and sending

| Table                                                                                                   | Purpose and key foreign keys                                        | Status                                              |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------- |
| `campaigns` -> `campaign_versions` -> `campaign_steps`                                                  | One per Role. Versions are immutable and pin Brain and JD versions. | **status** draft, ready, launched, paused, archived |
| `campaign_copy_drafts`                                                                                  | AI sequence drafts.                                                 | `work_status` vocabulary                            |
| `campaign_publication_batches` -> `campaign_memberships`                                                | Published candidates.                                               | **status** pending_enrichment to completed          |
| `sequence_enrollments`                                                                                  | A candidate in a sequence. `sending_inbox_id`, `release_batch_id`.  | **status** `sequence_status`                        |
| `sequence_step_executions`, `sequence_send_plans`, `enrollment_control_transitions`, `enrollment_holds` | Per-step state, stop or resume intents, holds.                      | transition **state** pending to superseded          |
| `company_sending_domains` -> `sending_domains` -> `sending_inboxes`                                     | Company domain, Role setup and exclusive mailboxes.                 | domain **status**; inbox **warmup_status**          |
| `sending_policy`, `sending_warmup_policy`                                                               | Singleton policy rows.                                              | none                                                |
| `mailbox_send_ledger`, `send_release_batches`, `send_execution_reservations`                            | Day plan and immutable release batches.                             | batch **state** prepared to settled                 |
| `sending_history_corrections`                                                                           | Immutable correction: observation/message pairs, ledger and actor.  | none                                                |
| `provider_campaigns`, `provider_campaign_transitions`, `provider_campaign_control_requests`             | Provider-side campaign state and ordered controls.                  | `launch_state`, `desired_state`, `observed_state`   |
| `sending_release_*`, `scoped_sending_*`                                                                 | Release authority and scoped acceptance ledgers.                    | grants and receipts                                 |

`company_sending_domains` owns the unique physical domain and its Company.
Role setups reference it through a Company-and-name-scoped foreign key; reuse
creates new inboxes and extra-account intent, without another domain purchase.

`sending_inboxes.released_at` is null while a Role holds a mailbox. Archiving the
Role sets it on each live mailbox. The row keeps its setup, address, history and
warm-up, and the address stays claimed.

### Messaging and triage

| Table                                                                                                   | Purpose and key foreign keys                                                     | Status                                                  |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `conversations`                                                                                         | Thread. `company_id`, `role_id`, `candidacy_id`, `campaign_id`, `submission_id`. | **triage_state** unread, open, handled; `close_outcome` |
| `messages`, `message_participants`, `message_delivery_events`, `message_revisions`                      | Bodies and delivery facts.                                                       | `delivery_status`                                       |
| `replies`                                                                                               | Keyed by `message_id`.                                                           | **triage_status**, **classification_state**             |
| `reply_label_events`, `reply_classification_jobs`, `reply_classification_handoffs`, `triage_edge_cases` | Label history, fenced jobs, handoff generations.                                 | job **status**                                          |
| `message_draft_jobs`, `message_drafts`                                                                  | Reply and note drafts.                                                           | draft **status** suggested to discarded                 |
| `triage_reply_sends`                                                                                    | Frozen outbound reply.                                                           | **status** queued to failed                             |
| `webhook_inbox`, `webhook_dedupe_keys`, `sending_observations`                                          | Provider intake.                                                                 | inbox **status**                                        |

### Client approval and tasks

| Table                                                                                         | Purpose and key foreign keys                                          | Status                                |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------- |
| `provider_connections` -> `slack_installations` -> `slack_channels`                           | Slack connection and one live channel per Company.                    | **status** `connection_status`        |
| `slack_channel_requests`                                                                      | Channel creation requests.                                            | requested, created, failed            |
| `submissions`                                                                                 | `[candidacy_id, role_id]`, `slack_channel_id`, `delivery_channel_id`. | **status** `submission_status`        |
| `submission_decisions`, `submission_decision_corrections`                                     | Append-only client decisions and Member corrections.                  | `decision` approve, pass, bypass      |
| `submission_transcript_messages`, `submission_slack_transcript_chunks`, `slack_thread_events` | Frozen transcript and receipts.                                       | none                                  |
| `slack_client_policy`                                                                         | Singleton chase policy.                                               | none                                  |
| `operator_tasks`                                                                              | Tasks surface. Unique `dedupe_key` while open.                        | **status** open, completed, dismissed |

### Agent chat

| Table                    | Purpose and key foreign keys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Status                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `chat_pilot_members`     | The Members enrolled in the chat pilot. `member_id` is the key and a foreign key to `members`. Ids and a timestamp only, no personal data. Backed up.                                                                                                                                                                                                                                                                                                                                                                                                        | none; a row means enrolled                                                                                 |
| `agent_conversations`    | A Member's chat. `owner_member_id`, optional focus `[company_id, role_id] -> roles [company_id, id]`. `last_ordinal` is the counter that messages and tool calls share.                                                                                                                                                                                                                                                                                                                                                                                      | `visibility` private, link; `archived_at`; `lock_version`                                                  |
| `agent_turns`            | One request and its answer. `conversation_id`, `requested_by_member_id`, `ai_run_id`, `[prompt_version_id, provider]`. A generated `active_conversation_id` with a unique index allows one running turn per conversation. `cost_micro_usd` and `cost_calculation_status` hold the summed step cost, calculated, unpriced or unknown.                                                                                                                                                                                                                         | **status** running, succeeded, failed, cancelled, interrupted                                              |
| `agent_messages`         | Member, assistant and system lines. `[turn_id, conversation_id]`. `search_tsv` covers Member text only.                                                                                                                                                                                                                                                                                                                                                                                                                                                      | **status** streaming, complete, cancelled                                                                  |
| `agent_tool_calls`       | Tool calls with input, result and model result JSON. `[turn_id, conversation_id]`. `subject_person_ids` lists the people the snapshots concern. `redacted_at` is set once retention replaced the three payloads with a marker. `proposed_action_id` names the proposal a `proposed` call made, and a `proposed` call must have one.                                                                                                                                                                                                                          | **status** running, ok, proposed, conflict, refused, unavailable, cancelled                                |
| `agent_proposed_actions` | One action the agent proposed and the owner confirms on a card. `tool_call_id` (unique) and `[turn_id, conversation_id]` point back at the call and turn, `owner_member_id` and `confirmed_by_member_id` at Members, and an optional scope `[company_id, role_id] -> roles [company_id, id]`. `payload_json` is what a confirmation executes and `payload_sha256` is its hash. `display_json` is what the card draws. `redacted_at` is set when retention replaced both with a marker; the hash stays, and the proposal is then never pending or confirming. | **status** pending, confirming, executed, partially_executed, failed, stale, expired, dismissed, cancelled |
| `agent_job_watches`      | A chat's watch on a background job it started. `conversation_id` and `tool_call_id` are foreign keys. `resource_type` is `sourcing_run` and `resource_id` names the run, with no foreign key because the column is polymorphic. Unique per `[conversation_id, resource_type, resource_id]`. Ids, a state token and times only, so it holds no personal data.                                                                                                                                                                                                 | **state** queued, searching, judging, done, failed, stopped; `settled_at` set for the last three           |

## State machines and their doors

| Machine                  | Writer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Candidate pipeline       | `private.transition_candidate` is the only writer. Each call appends one `candidate_state_events` row and bumps `lock_version`. The Member door `private.record_candidate_stage` calls it for the post-introduction stages and final outcomes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Review disposition       | `private.approve_reviewed_candidate`, `private.reject_reviewed_candidate`. `not_reviewable` comes from the judgement settle doors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Analysis suggestion      | `private.set_sourcing_analysis_suggestion_status` moves pending and dismissed to each other. `private.apply_sourcing_analysis_suggestion` moves pending to applied and saves the version through `save_sourcing_strategy_edit` in the same transaction. Applied is final.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Sourcing run             | `request_sourcing_run`, `claim_sourcing_run`, `complete_sourcing_run`, `fail_sourcing_run`, `dead_letter_sourcing_run`, and the page and judgement doors.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Sequence enrollment      | `settle_pending_enrollments`, `stop_enrollment`, `record_reply`, `record_hard_bounce`, `cascade_company_suppression`, `record_enrollment_stopped`, `complete_sequence_from_send_facts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Triage thread            | `accept_reply_handoff`, `open_triage_thread`, `close_triage_thread_internal` and its callers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Submission               | `submit_from_triage`, `claim_submission_delivery`, `settle_submission_delivery`, `record_submission_decision`, `withdraw_submission`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Sending domain and inbox | `setup_role_sending`, `reuse_company_sending_domain`, `add_role_sending_mailbox`, `record_sending_domain_ordered`, `record_sending_inbox_observation`, `retire_role_sending`. `archive_role` sets `sending_inboxes.released_at`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Campaign                 | `launch_campaign`, `pause_campaign`, trigger `roles_archive_stops_campaign`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Company data-use policy  | `record_company_data_use_policy`, and `create_role_draft_with_company_policy_and_job_description` for a new Company. `companies.current_data_use_policy_id` is the policy in force.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Member                   | `bootstrap_member`, `bind_authenticated_member`, `manage_member_add`, `manage_member_revoke`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Agent proposed action    | `private.create_agent_proposed_action` writes pending under the turn's runner fence, for a `spend`, `reach_people`, `hard_to_undo` or `candidate_decision` call, and sets `agent_tool_calls.proposed_action_id`. `begin_agent_proposed_action` is the owner's one confirm click: it answers a settled proposal first (the same key replays it), then a click holding a live 60 second lease (`in_progress`), then expiry of a pending proposal after 30 minutes, then a payload hash that is not the one the card showed (`stale`, row left pending), then invalid excluded batch items. It writes `confirming` with the click's key and lease and keeps the first `confirmed_at` and excluded items; a click after the lease takes it over. `settle_agent_proposed_action` writes executed, partially_executed, failed or stale, fenced on `confirming` and the click's key, audits ids only and adds a token-only system note to the conversation. `dismiss_agent_proposed_action` and `load_agent_proposed_action` serve the card; the load ends a pending proposal past its time. `private.find_requested_sourcing_run` is a read for a takeover: it returns the `exa_search` run the actor requested for a Role and thread under an idempotency key, from `job_runs.idempotency_key` and `sourcing_runs.job_run_id`, whatever state the thread, Role Brain or key are in now. `settle_agent_tool_call` refuses `proposed` without a pending proposal of that call and cancels one when the call settles any other way, and `close_agent_turn` cancels the proposals of calls it cancels. `redact_expired_agent_transcripts` ends a proposal it redacts, so no confirm door can reach the marker. Only `provena_web` executes these doors. |
| Agent job watch          | `private.settle_agent_proposed_action` opens a watch when an executed `sourcing_run_search` proposal's result names a search run of the proposal's Role, reading the run under a share lock. The trigger `sourcing_runs_notify_agent_job_watch` (`after update of status`, when the status changed) calls `private.notify_agent_job_watch` with the mapped state: queued, running as searching, evaluating as judging, completed as done, failed, cancelled as stopped. `partially_completed` maps to none. Every door that writes a run's status therefore notifies its watches in its own transaction. The helper locks the watches and skips one already in the state. For done, failed or stopped it sets `settled_at`, moves the conversation's `attention_at` and `last_activity_at` and adds a system note of ids and tokens (`Job sourcing_run <id> settled: done.`); a later state that is not settled clears `settled_at`. A status write locks the run, then the watch, then the conversation. The settle door locks the conversation, the proposal, then the run, and a run has watches only once its settle committed, so the orders cannot cycle. `load_agent_job_watches` returns a conversation's newest 20 watches with the run's counts, spend and failure code to its owner or, for a `link` chat, any active Member, without moving `last_viewed_at`. `list_agent_waiting_jobs` returns the owner's done watches that settled after the chat was last viewed. Only `provena_web` executes the two reads and the settle door; the helper and trigger function have no grant.                                                                                                                                                |
| Agent turn               | `private.request_agent_turn` writes running and enforces one running turn per conversation, three running turns per Member and 30 requests per ten minutes. `complete_agent_turn`, `fail_agent_turn` and `stop_agent_turn` write the terminal states. `interrupt_expired_agent_turns` writes interrupted once `lease_expires_at` has passed. `record_agent_turn_step`, `begin_agent_tool_call`, `settle_agent_tool_call`, `load_agent_turn_control` and `load_agent_turn_context` are fenced on `runner_token`, which every terminal write clears. `load_agent_turn_context` is read-only: it returns the focus, the Member's words and the newest earlier turns with provider state, tool input and the model projection only in the full window, and never a tool call's full result. A call without personal data cannot name people: `settle_agent_tool_call` refuses it. Each final step carries its priced cost and the turn's status folds unknown over unpriced over calculated; `close_agent_turn` copies it to the `ai_runs` row, except that a turn that is not succeeded, or recorded no step, is unknown.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Chat pilot               | `private.set_chat_pilot_enrollment` enrolls or withdraws one Member by email, granted to no runtime role, so only the table owner can run it, and audits the change as a system action without the email. `private.load_chat_pilot_enrollment` is the web runtime's read of its own row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Agent conversation       | `rename_agent_conversation`, `archive_agent_conversation`, `restore_agent_conversation`, `set_agent_conversation_focus` and `set_agent_conversation_visibility` compare `lock_version`. `mark_agent_conversation_viewed` only moves `last_viewed_at`. `load_agent_conversation_head` is a read for the owner's own lock version, focus, title and archive state that writes nothing, so a tool can compare-and-set without marking the chat viewed. An archive is refused while a turn runs. `load_agent_conversation` returns each tool call with `redactedAt` and no result once it is redacted. It also returns `checkedPersonIds`, the call's `subject_person_ids` that this read looked up, and `suppressedPersonIds`, those of them with an active suppression right now for the conversation's Company, by person, LinkedIn identifier or email. With no focus a person counts as suppressed when any active suppression in any Company matches, whether or not they are a candidate there. A person missing from `checkedPersonIds` was never checked. The lookup is `private.agent_suppressed_person_ids`, once per page, for calls that are not redacted; both lists are empty for a redacted call.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Role                     | `activate_role_for_sourcing` writes draft to active. `archive_role` writes draft, active or paused to archived.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Provider effect          | Claim, complete, fail, mark ambiguous, release doors over `app.idempotency_records`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Candidate pipeline edges, defined twice and kept equal:

- `surfaced` to `cpl_approved` or `cpl_rejected`.
- `cpl_approved` to `published`, then to `in_sequence` or `replied`.
- `in_sequence` to `replied`, then `submitted`.
- `submitted` to `client_approved`, `client_passed` or `introduced`.
- `client_passed` and `client_approved` move to each other. `client_approved`
  moves to `introduced`.
- `introduced` to `scheduled` or `rejected_by_client`. `scheduled` to
  `interviewing` or `rejected_by_client`. `interviewing` to `offer` or
  `rejected_by_client`. `offer` to `hired`, `offer_declined` or
  `rejected_by_client`.
- `cpl_rejected`, `hired`, `offer_declined` and `rejected_by_client` are
  terminal.

The SQL function is `private.candidate_transition_is_legal`. The TypeScript copy
is `legalTransitions` in `packages/domain/src/candidate-pipeline.ts`. A check
requires a reason for `cpl_rejected` and `client_passed`.

`private.record_candidate_stage` writes the edges after `introduced` from the
Candidates tab. It accepts only `scheduled`, `interviewing`, `offer`, `hired`,
`offer_declined` and `rejected_by_client`, checks the active
Member pair, and refuses an archived Role (`role_inactive`) or a Company that is
not active. It compares the caller's `lock_version`, replays a repeated request
from `app.idempotency_records` under the scope `candidate_stage:<candidacy>`, and
writes one `app.audit_events` row that holds identifiers only. The event has
`source_type` `stage_update` and the idempotency key as `source_id`. The optional
note goes to `candidate_state_events.reason` and is optional for every target,
including the three outcomes. `rejected_by_client` is reachable from
`introduced` as well, because a Role with client review switched off reaches
`introduced` without an earlier client decision. `private.load_role_candidate_stages`
is the matching read and keeps listing a candidacy at an outcome.
`private.load_role_candidates_v2` is the web read behind the Candidates tab (the
v1 door stays for a web build that has not rolled). It
returns one summary row, with a count for each of the 16 states, followed by one
page of candidacies. Each row carries the person's name, title and company, the
tier and score, the current state, whether a campaign membership is LinkedIn
only and the chat that found it. The found-by keys (`foundByStrategyId`,
`foundByThreadNumber`, `foundByThreadTitle`, `foundByRunSource`) come from the
lowest-numbered non-cancelled run holding an eligible result row for the
candidacy, so a candidacy a stopped run opened and a kept run took over names
the kept run's chat. They are all null when no such run exists and when that run
is a `candidate_csv` run, which has no chat. The caller may narrow the rows to one state; the counts are never
narrowed. It checks the active Member pair and an active Company, and an
archived Role stays readable. `private.load_role_candidate_detail_v2` is the web
read behind the Candidates tab slide-over. It is keyed by Role and candidacy, so
a candidacy of another Role answers `not_found`; the other outcomes are
`actor_forbidden`, `role_not_found` and `invalid_request`. It returns the
candidacy's name, headline, title and company, tier, score, current state and the
same four found-by keys,
the saved profile (the candidacy's pinned snapshot, else the person's current
one, and none when the snapshot is redacted), and the state history in sequence
order with each event's actor kind and, for a Member, display name. It never
returns `candidate_state_events.reason`, which holds Member notes. Both reads leave
out a Candidacy that only stopped searches hold
(`private.candidacy_held_only_by_stopped_searches`): the page neither lists nor
counts it and the detail answers `not_found`. The list door inlines that
helper's four conditions as anti-joins so they are evaluated as sets, so a change
to the helper must change `private.load_role_candidates_v2` with it. None of these
doors touches the weekly approval count, which reads the latest state of each
approved candidacy and keeps counting one that has been hired, has declined an
offer or has been rejected by the client; only a correction to `client_passed`
removes it.

Review dispositions are `pending`, `approved`, `rejected`, `skipped` and
`not_reviewable`. The partial unique index `review_actions_one_terminal_idx`
allows one approve or reject per result.

`review_actions.decision_context_json` is null or a schema-tagged object. Its
check `review_actions_decision_context_check` calls
`private.review_decision_context_valid`, which dispatches on `schemaVersion` to
one validator per version. Versions 1, 2 and 3 are valid. Versions 1 and 2 name
where the Member decided in a `view` key, which is `table`, `cards` or `focus`.
Rows stored before the Focus view keep `table` or `cards`, and the list only
grows: `private.review_decision_context_v1_valid` is the one validator for it,
and version 2 validates through it. Version 3 is a decision made from a card in
the sourcing chat. Its `view` is `chat`, it has its own validator
(`private.review_decision_context_v3_valid`, exactly ten keys) and it never
validates through version 1, so a table, cards or focus view cannot be stored
under it.

`feedback_events.kind` includes `cpl_approval`, written by the approve door. The
check `feedback_events_cpl_approval_shape_check` requires a Member actor, a
Candidacy, a `review_action` source, a `reason_code` and a version 2 snapshot of
one to three tags.

`private.load_candidate_decision_lineage` is the read model that follows each
terminal approve or reject to its outcome. Migration
`supabase/migrations/20261012150200_candidate_decision_lineage.sql` defines it.
A call names exactly one Role or one Company and pages by keyset
(`occurred_at`, review action id), at most 500 rows. It returns one row per
decision and no row for a stored `skip` action. Each row is identifiers, enum
values and timestamps only, with a missing link as an explicit null:

| Hop                | Columns                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Decision           | review action, `action`, `decided_at`, actor Member, the rejection feedback event, bulk operation                                 |
| Sourcing           | result, Candidacy, Role, Company, Person, profile snapshot, run, parent and root run, strategy and its version                    |
| Brain versions     | Role and Company Brain versions of the strategy version and of the run, and the strategy version's `ai_run_id`                    |
| Judge              | `candidate_evaluations` row, its `ai_run_id` and the run's `prompt_version_id`; null for a result that was never judged           |
| Candidacy          | current pipeline state and its state event                                                                                        |
| Client decision    | latest submission attempt, its `submission_decisions` row, and its newest `submission_decision_corrections` row                   |
| Reply              | newest reply on the Candidacy's messages, `current_label`, `current_label_source`, and the latest `reply_label_events` row        |
| Feedback and stage | `feedback_events.kind` values of the Candidacy in time order, and the latest `introduced`, `scheduled`, `interviewing` or `offer` |

The door is a stable security definer function granted to `provena_worker`
alone and takes no actor. No TypeScript adapter calls it. It returns the
Candidacy state, the post-introduction state and the feedback kinds as `text`
and `text[]`, not as their enums: a function that names an enum in its
signature blocks the drop-and-recreate swap of that enum in a later migration.

A sourcing run has at most one active run per Role across providers, enforced by
`sourcing_runs_one_active_search_idx` over `crust_search` and `exa_search`
(through `private.is_search_run_source`), which a `cancelled` run leaves free.
An `exa_search` run needs a version with a stored query plan (`plan_missing`
otherwise) and a dollar cap of 100000 to 10000000 micro-dollars; its page claim
stops with `credit_cap` when spend plus the next variant's projected price would
pass the cap. `app.run_source` gained `exa_search` in the same migration that
uses it by text only, because an enum value cannot be named until the
transaction that adds it commits.
`private.stop_sourcing_run` is the only door that writes `cancelled`. A failed run must carry a failure code,
enforced by `sourcing_runs_failure_code_status_check`.

Provider effect states live in `packages/domain/src/provider-effect.ts`:
`pending` to `accepted`, `ambiguous` or `failed`; `accepted` to `confirmed`,
`ambiguous` or `failed`; `ambiguous` to `confirmed`, `failed` or `pending`.

## Cross-cutting tables

| Table                                                         | Purpose                                                                                                                                                                                                                            |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.schema_revisions`                                        | One row per migration with `minimum_runtime_revision`. Excluded from Prisma.                                                                                                                                                       |
| `app.idempotency_records`                                     | Unique `(scope, idempotency_key)`, `request_hash`, stored receipt, claim token and generation. Also the provider-effect store.                                                                                                     |
| `app.audit_events`                                            | Append-only. Actor kind, correlation id, before and after JSON, `ip_hash`.                                                                                                                                                         |
| `app.outbox_events`                                           | Transactional outbox. See [background-jobs.md](background-jobs.md).                                                                                                                                                                |
| `app.job_runs`                                                | Durable worker attempt with lane, lease and heartbeat.                                                                                                                                                                             |
| `app.ai_prompt_versions`, `app.ai_runs`, `app.ai_run_sources` | Prompt rows, one row per model call, immutable input sources. See [ai-platform.md](ai-platform.md).                                                                                                                                |
| `app.webhook_inbox`                                           | Verified provider payloads with lease and retention columns.                                                                                                                                                                       |
| `app.training_dataset_releases`                               | Immutable ledger of training dataset releases: as-of bound, production project ref, head, versions, pseudonym key id, selection, counts and a unique manifest checksum. Written only by `private.record_training_dataset_release`. |

## Modelling conventions

- Ids are `uuid default gen_random_uuid()`. Singletons use
  `singleton boolean primary key default true check (singleton)`.
- Parents expose `unique (id, role_id)` or `(company_id, id)`. Children use
  multi-column foreign keys so a row cannot cross Company or Role scope.
- Timestamps are `timestamptz` defaulting to `pg_catalog.transaction_timestamp()`.
  Event tables split `occurred_at` from `recorded_at`. Checks tie lifecycle
  timestamps to status.
- Optimistic concurrency uses `lock_version bigint`. Doors take
  `p_expected_lock_version` and answer `state_conflict` or `conflict`.
- Constraints are named `<table>_pkey`, `_key`, `_fkey`, `_check`, `_idx`.
- Append-only history uses `<table>_immutable` triggers that call
  `private.reject_immutable_product_row()` with errcode `55000`. Specialised
  guards include `protect_ai_prompt_version`, `protect_outbox_event_intent` and
  `protect_job_description_version`.
- Enum changes use a swap that appends labels. Newer status columns use text
  with a named check. `comment on` statements record column contracts.

## Domain package invariants

`packages/domain` has no runtime dependencies and exports from
`packages/domain/src/index.ts`. Many rules mirror SQL.

| Module                                           | Holds                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `packages/domain/src/company-suppression.ts`     | Email and LinkedIn normalization and identifier matching. Gmail dots are not folded.     |
| `packages/domain/src/candidate-pipeline.ts`      | Legal graph, reason rules, history replay checks.                                        |
| `packages/domain/src/candidate-stage.ts`         | The recorded stage targets, the next stage for a state and the note limit.               |
| `packages/domain/src/candidate-review-reason.ts` | Standard rejection codes and the text limit.                                             |
| `packages/domain/src/triage/`                    | Labels, thread states, badges, grounding rules for drafts, quoted text handling.         |
| `packages/domain/src/slack/`                     | Decision kinds, channel health vocabularies, task kinds, templates, transcript chunking. |
| `packages/domain/src/sending/`                   | Day policy, ramp ceilings, control intents, scoped authority, send attribution.          |
| `packages/domain/src/provider-effect.ts`         | Effect identity and state machine.                                                       |
| `packages/domain/src/personal-data.ts`           | Guards that keep personal data out of events and logs.                                   |

Shared vector files run one case list in several places. The suppression vectors
`packages/domain/src/company-suppression.vectors.json` run in
`packages/domain/test/company-suppression-conformance.test.ts`. The same JSON is
embedded in `supabase/tests/38_publish_campaign_members.test.sql`.
`scripts/database/publication-normalizer-vectors.test.ts` asserts the two copies
are equal.

## Personal data classification

Tables that hold personal data:

- Candidates: `people`, `person_profile_snapshots`, `person_identifiers`,
  `person_highlights`.
- Contact and suppression: `contact_methods`, `company_suppression_identifiers`.
- Message bodies: `messages`, `message_revisions`, `message_participants`,
  `message_drafts`, `triage_reply_sends`, `submission_slack_transcript_chunks`,
  and note text on `submissions`, `criterion_verdict_corrections` and
  `sourcing_sample_labels`.
- Sending ledgers: `sending_outbound_evidence_acknowledgements`,
  `sending_observations`, `send_release_batch_members`,
  `sending_address_ownership`, `scoped_sending_grant_members`.
- Provider intake: `webhook_inbox.payload_json`, `import_rows.raw_json`.
- Intake: `intake_transcripts`, `transcript_lines`, `role_requests`, and
  hiring-manager columns on `roles`.
- People and channels: `external_actors`, `members`, `slack_channels`,
  `slack_channel_requests`, `sourcing_chat_turns.member_message` (null on a system turn).
- Member notes: `candidate_state_events.reason`, which holds the optional note
  on a recorded stage.
- Staff-written free text that may name people: `company_data_use_policies.note`
  and `company_data_use_policies.document_reference`.
- Agent chat: `agent_conversations.title`, `agent_messages.text` and
  `agent_messages.provider_state_json`, which can name candidates, and
  `agent_tool_calls.input_json`, `result_json` and `model_result_json`, which
  hold candidate and contact snapshots. `agent_tool_calls.subject_person_ids`
  names the people those snapshots concern. `sourcing_get_pack` and
  `candidate_get_profile` store a `candidate` call and name every person in
  their result. `roles_get_brief` and `sourcing_list_packs` store a `none` call,
  name nobody, and keep Brain and job description text only after
  `redactPersonalData` masked its emails, URLs, phones and credentials.
  `agent_proposed_actions.payload_json` and `display_json` can name candidates
  for a batch proposal. The settle door's audit row and system note hold ids and
  tokens only.
- Job watches are not in this list: `agent_job_watches` holds identifiers, a
  state token and times, and the system note a settled job adds holds a run id
  and a state token only.

Protection layers:

1. Structural: RLS on every table, no runtime table grants, access only through
   doors. The non-runtime `provena_dataset_reader` reads only granted columns.
   It never reads `people`, `members`, chat turns or message bodies, and it
   reads snapshot names and Company names and domains only so an export can
   scrub them. See [database-access.md](database-access.md).
2. Hashing instead of storage: `value_hmac`, `checked_identifier_hashes_json`,
   `ip_hash`, test recipient hashes.
3. Retention doors: `private.redact_expired_webhook_payloads`,
   `redact_sending_outbound_evidence`, `redact_expired_filtered_profile_snapshots`,
   `redact_expired_agent_transcripts`. The last one runs 12 months after a tool
   call that touched personal data finishes, or starts when it never finished.
   It replaces `input_json`, `result_json` and `model_result_json` with
   `{"redacted":true}` and nulls `agent_messages.provider_state_json` for turns
   that old. In the same statement it replaces `payload_json` and `display_json`
   of the proposals those calls made with the marker, keeps `payload_sha256`,
   and ends a proposal that was still pending (expired) or confirming (failed,
   `payload_redacted`), so a redacted proposal is never confirmable. Messages,
   `display_json` of messages, status and `subject_person_ids` stay. It refuses a
   clock more than five minutes ahead of the database.
4. Events and logs: `findUnsafeEventValues` allowlists event values and
   `findPersonalDataMatches` detects emails, URLs, phones and credentials. Names
   cannot be detected by shape. The canary is
   `packages/testkit/src/personal-data-canary.ts`.
5. Backups: `infrastructure/backups/production-classification.json` assigns a
   disposition per table. See
   [operations-and-infrastructure.md](operations-and-infrastructure.md).
6. Training export de-identification:
   `packages/domain/src/training-dataset-redaction.ts` replaces identifiers
   with keyed HMAC pseudonyms, coarsens dates and moves protected-attribute
   evidence to an audit partition. Member notes and other free text are
   dropped when they match personal data or a name token. Candidate names and
   client Company names and domains are read only to scrub them. Redaction
   version 2 reads a stored profile of any schema version 1 to 5 through its
   own provider-neutral reader: an employer is a `employerKey`, the provider
   id namespaced by provider and then pseudonymised under the `employer`
   scope (it is null when the employer's name was scrubbed), a school keeps its
   scrubbed `degree` and year dates, and a version outside 1 to 5 fails the
   export. Decision context
   version 3 (the chat) keeps its ten keys with the turn and prompt version
   pseudonymised. Checklist evidence version 7 keeps `provider` and
   `profileSchemaVersion` in features and marks each audit row with its
   provider. A spec v2 `queryPlan` never becomes a feature: only its variant
   count and `numResults` reach the audit partition. Free text that asks for an age or a gender (a
   strategy version's `prompt_text`, notes, labels, ranking and judgement texts,
   and every other `gate` column: criteria, judge explanations, reasons, correction and label notes) moves to the audit partition as `protected_wording`,
   always for `prompt_text` and notes of a version with a protected requirement. Each release is one
   immutable `app.training_dataset_releases` row written by
   `private.record_training_dataset_release`.

## Known gaps

- No door writes `roles.status` to `paused`, and no door leaves `archived`.
  pgTAP tests update roles directly.
- No door writes `sourcing_runs.status` to `partially_completed`.
- The doc string on `isSuppressionReason` in
  `packages/domain/src/company-suppression.ts` says six reasons. The list holds
  seven, including `bounce` and `unsubscribe`, which the database check refuses.
- The write path for `campaigns.status = 'ready'` is not traced.
- `app.role_requests` has no producer after the baseline migration.
- The SQL comment on `private.record_reply_content` states that nothing
  redacts an inbound message body. `messages.raw_payload_retention_expires_at`
  exists, and no redaction door for message bodies was found.
- Member text, assistant text and `agent_messages.display_json` are never
  redacted, and assistant text can name candidates. A proposal is redacted only
  with a call that declared personal data, so one made by a call declared
  `none` keeps its payload.
- No door erases a person from chat. `agent_tool_calls.subject_person_ids` is the
  column an erasure would use; a proposal carries no such column.
