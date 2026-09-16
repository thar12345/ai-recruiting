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
      name: "app.candidate_signal_policies",
    },
    {
      disposition: "migration-recreated",
      name: "app.enrichment_policy",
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
      name: "app.sourcing_batch_runtime_policy",
    },
    {
      disposition: "migration-recreated",
      name: "app.sourcing_enrichment_policies",
    },
    {
      disposition: "migration-recreated",
      name: "app.sourcing_evaluation_call_permits",
    },
    {
      disposition: "migration-recreated",
      name: "app.sourcing_run_route_policies",
    },
    {
      disposition: "migration-recreated",
      name: "app.sourcing_scoring_cost_policies",
    },
    {
      disposition: "migration-recreated",
      name: "app.sourcing_strategy_ai_invocation_policies",
    },
    {
      disposition: "migration-recreated",
      name: "app.strategy_ai_submission_policies",
    },
  ]);
  assert.equal(exported.length, 176);
  for (const name of [
    "app.candidate_import_jobs",
    "app.candidate_import_lookup_receipts",
    "app.candidate_import_profile_references",
    "app.candidate_import_row_revisions",
    "app.contact_bounce_applications",
    "app.crust_token_rate_gate",
    "app.enrichment_attempts",
    "app.enrichment_call_gate",
    "app.enrichment_work_items",
    "app.provider_campaign_control_settlement_receipts",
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
    "app.person_identity_subjects",
    "app.sourcing_endpoint_call_gates",
    "app.sourcing_evaluation_attempts",
    "app.sourcing_evaluation_replacement_authorizations",
    "app.sourcing_evaluation_work_items",
    "app.sourcing_provider_attempts",
    "app.sourcing_run_completion_revisions",
    "app.sourcing_run_continuations",
    "app.sourcing_run_jobs",
    "app.sourcing_run_retry_authorizations",
    "app.sourcing_run_retry_items",
    "app.sourcing_run_route_allocations",
    "app.sourcing_run_route_cohorts",
    "app.sourcing_run_routes",
    "app.sourcing_run_terminal_actions",
    "app.sourcing_search_profile_references",
    "app.sourcing_search_quarantines",
    "app.sourcing_search_receipt_rows",
    "app.sourcing_search_receipts",
    "app.sourcing_search_replacement_authorizations",
    "app.sourcing_search_settlements",
    "app.strategy_generation_attempt_refusals",
    "app.strategy_generation_candidates",
    "app.sourcing_signal_probes",
    "app.strategy_indexed_value_attempts",
    "app.strategy_indexed_value_checks",
    "app.strategy_pool_probes",
    "app.company_events",
    "app.employer_fact_requests",
    "app.employer_facts",
    "app.candidate_signal_evaluations",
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
