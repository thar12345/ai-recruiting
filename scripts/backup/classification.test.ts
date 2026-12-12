import assert from "node:assert/strict";
import test from "node:test";

import type { Client } from "pg";

import {
  parseProductionBackupClassification,
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
  type DatabaseTableInventoryRow,
} from "./classification.js";

const schemaRevisionRow: DatabaseTableInventoryRow = {
  backup_restrictive_filter: false,
  backup_select: false,
  backup_select_policy: false,
  name: "app.schema_revisions",
  row_security: true,
};

test("loads the checked production classification", () => {
  const classification = readProductionBackupClassification();
  const recreated = classification.databaseTables.filter(
    ({ disposition }) => disposition === "migration-recreated",
  );
  const exported = classification.databaseTables.filter(
    ({ disposition }) => disposition === "exported",
  );

  assert.equal(classification.formatVersion, 1);
  assert.deepEqual(classification.storageBuckets, [
    { disposition: "exported", name: "candidate-imports" },
    { disposition: "exported", name: "heyreach-exports" },
    {
      disposition: "exported",
      name: "intake-transcripts",
    },
  ]);
  // A table a migration populates cannot also be restored from a backup: the
  // recovery drill replays migrations and then restores data, so the second
  // pass would collide with the first. Release-shipped reference and policy
  // rows therefore sit on the migration side of the contract.
  assert.deepEqual(recreated, [
    {
      disposition: "migration-recreated",
      name: "app.ai_prompt_versions",
    },
    {
      disposition: "migration-recreated",
      name: "app.autonomous_sourcing_policy_versions",
    },
    {
      disposition: "migration-recreated",
      name: "app.chat_rollout_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.enrichment_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.linkedin_delivery_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.outcome_projection_cursors",
    },
    {
      disposition: "migration-recreated",
      name: "app.person_profile_refresh_queue_cursor",
    },
    {
      disposition: "migration-recreated",
      name: "app.role_talent_study_cursors",
    },
    {
      disposition: "migration-recreated",
      name: "app.role_target_ranking_cursors",
    },
    {
      disposition: "migration-recreated",
      name: "app.schema_revisions",
    },
    {
      disposition: "migration-recreated",
      name: "app.sending_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.slack_client_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.talent_intelligence_policy_versions",
    },
    {
      disposition: "migration-recreated",
      name: "app.talent_pool_refresh_state",
    },
    {
      disposition: "migration-recreated",
      name: "app.talent_role_kind_cursors",
    },
  ]);
  assert.equal(exported.length, 363);
  for (const name of [
    "app.candidate_compensation_estimates",
    "app.role_compensation_clarifications",
    "app.landing_search_requests",
    "app.candidacy_booking_refs",
    "app.booking_accounts",
    "app.booking_connect_invitations",
    "app.meeting_booking_alerts",
    "app.meeting_bookings",
    "app.linkedin_admission_observations",
    "app.linkedin_campaign_stage_effects",
    "app.linkedin_campaign_stages",
    "app.linkedin_enrollment_actions",
    "app.linkedin_control_intents",
    "app.linkedin_inbox_polls",
    "app.linkedin_stage_participations",
    "app.linkedin_triage_replies",
    "app.linkedin_delivery_capability_evidence",
    "app.linkedin_delivery_authorizations",
    "app.linkedin_delivery_authorization_revocations",
    "app.linkedin_delivery_effect_admissions",
    "app.linkedin_delivery_dispatches",
    "app.linkedin_delivery_observations",
    "app.linkedin_action_admissions",
    "app.linkedin_action_refunds",
    "app.linkedin_sender_action_budgets",
    "app.linkedin_provider_gates",
    "app.linkedin_role_delivery_cursors",
    "app.linkedin_delivery_effect_subjects",
    "app.linkedin_delivery_effect_members",
    "app.linkedin_message_observations",
    "app.linkedin_role_activations",
    "app.linkedin_sender_incidents",
    "app.linkedin_sender_profile_owners",
    "app.outreach_contact_history",
    "app.outreach_contact_identity_keys",
    "app.outreach_person_reservations",
    "app.linkedin_sequence_reviews",
    "app.linkedin_sequence_sender_contexts",
    "app.linkedin_sequence_states",
    "app.linkedin_sequence_versions",
    "app.client_mailbox_invitations",
    "app.client_mailbox_oauth_sessions",
    "app.campaign_bounce_acknowledgements",
    "app.company_sending_domains",
    "app.triage_reply_send_history_corrections",
    "app.sending_history_corrections",
    "app.contact_bounce_applications",
    "app.crust_token_rate_gate",
    "app.enrichment_attempts",
    "app.enrichment_call_gate",
    "app.enrichment_work_items",
    "app.exa_rate_gate",
    "app.provider_campaign_control_settlement_receipts",
    "app.scoped_sending_adoption_checks",
    "app.scoped_sending_adoption_receipts",
    "app.scoped_sending_calendar_amendments",
    "app.scoped_sending_calendar_checks",
    "app.scoped_sending_calendar_restorations",
    "app.scoped_sending_campaign_bindings",
    "app.scoped_sending_daily_allowance_amendments",
    "app.scoped_sending_day_planning_repairs",
    "app.scoped_sending_effect_admissions",
    "app.scoped_sending_enrollment_bindings",
    "app.scoped_sending_generation_successors",
    "app.scoped_sending_grant_days",
    "app.scoped_sending_grant_members",
    "app.scoped_sending_grant_revocations",
    "app.scoped_sending_grants",
    "app.scoped_sending_lead_bindings",
    "app.scoped_sending_recipient_amendments",
    "app.scoped_sending_stop_obligations",
    "app.scoped_sending_stop_receipts",
    "app.send_execution_reservations",
    "app.send_release_batch_members",
    "app.send_release_batches",
    "app.sequence_send_plan_steps",
    "app.sequence_send_plans",
    "app.sequence_slot_fulfillments",
    "app.sending_address_ownership",
    "app.sending_outbound_evidence_acknowledgements",
    "app.sending_release_authorization_revocations",
    "app.sending_release_authorizations",
    "app.sending_release_capability_evidence",
    "app.sending_release_effect_admissions",
    "app.enrollment_control_transitions",
    "app.enrollment_holds",
    "app.local_outreach_acceptance_database_identity",
    "app.local_outreach_acceptance_effects",
    "app.local_outreach_acceptance_recipients",
    "app.local_outreach_acceptance_reconciliations",
    "app.local_outreach_acceptance_runs",
    "app.triggered_suppression_applications",
    "app.mailbox_send_ledger",
    "app.message_revisions",
    "app.slack_thread_events",
    "app.submission_decision_corrections",
    "app.submission_slack_transcript_chunks",
  ]) {
    assert.deepEqual(
      exported.find((entry) => entry.name === name),
      { disposition: "exported", name },
    );
  }
  assert.deepEqual(
    exported.find(({ name }) => name === "app.campaign_batch_dismissals"),
    {
      disposition: "exported",
      name: "app.campaign_batch_dismissals",
    },
  );
  assert.equal(
    exported.every(({ name }) => name.startsWith("app.")),
    true,
  );
});

test("requires sorted, unique, exact classification records", () => {
  for (const invalid of [
    {},
    { databaseTables: [], formatVersion: 2, storageBuckets: [] },
    {
      databaseTables: [
        { disposition: "exported", name: "app.z_table" },
        { disposition: "exported", name: "app.a_table" },
      ],
      formatVersion: 1,
      storageBuckets: [],
    },
    {
      databaseTables: [
        { disposition: "exported", name: "app.table" },
        { disposition: "excluded", name: "app.table" },
      ],
      formatVersion: 1,
      storageBuckets: [],
    },
    {
      databaseTables: [],
      formatVersion: 1,
      storageBuckets: [{ disposition: "exported", name: "../bucket" }],
    },
  ]) {
    assert.throws(() => parseProductionBackupClassification(invalid));
  }
});

test("requires every live app table to have one disposition", () => {
  const classification = readProductionBackupClassification();
  const inventory = classification.databaseTables.map(
    ({ disposition, name }): DatabaseTableInventoryRow => ({
      backup_restrictive_filter: false,
      backup_select: disposition === "exported",
      backup_select_policy: disposition === "exported",
      name,
      row_security: true,
    }),
  );
  assert.deepEqual(
    verifyDatabaseBackupClassification(classification, inventory),
    {
      excludedTables: classification.databaseTables
        .filter(({ disposition }) => disposition === "migration-recreated")
        .map(({ name }) => name),
      exportedTables: classification.databaseTables
        .filter(({ disposition }) => disposition === "exported")
        .map(({ name }) => name),
    },
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...schemaRevisionRow, name: "app.new_feature_table" },
      ...inventory,
    ]),
  );
});

test("requires grants and a read-all policy for exported RLS tables", () => {
  const classification = parseProductionBackupClassification({
    databaseTables: [{ disposition: "exported", name: "app.feature_records" }],
    formatVersion: 1,
    storageBuckets: [],
  });
  const row: DatabaseTableInventoryRow = {
    backup_restrictive_filter: false,
    backup_select: true,
    backup_select_policy: true,
    name: "app.feature_records",
    row_security: true,
  };

  assert.deepEqual(verifyDatabaseBackupClassification(classification, [row]), {
    excludedTables: [],
    exportedTables: ["app.feature_records"],
  });
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_select: false },
    ]),
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_select_policy: false },
    ]),
  );
  assert.throws(() =>
    verifyDatabaseBackupClassification(classification, [
      { ...row, backup_restrictive_filter: true },
    ]),
  );
});

test("reads the exact app-table and backup-policy inventory", async () => {
  let queryText = "";
  const rows = [schemaRevisionRow];
  const client = {
    query: async (text: string) => {
      queryText = text;
      return { rows };
    },
  } as unknown as Pick<Client, "query">;
  const result = await readDatabaseTableInventory(client);

  assert.equal(result, rows);
  assert.match(queryText, /namespace\.nspname = 'app'/u);
  assert.match(queryText, /has_table_privilege/u);
  assert.match(queryText, /policy_role\.rolname = 'provena_backup'/u);
  assert.match(queryText, /policy\.polpermissive/u);
  assert.match(queryText, /0::oid = any\(policy\.polroles\)/u);
});
