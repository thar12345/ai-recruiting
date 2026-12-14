import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { Client } from "pg";

import type {
  HostedDatabaseProvisioningConfig,
  HostedEnvironment,
} from "../../packages/config/src/release.js";
import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import type { MigrationFile } from "./migration-contract.js";
import {
  connectHostedRuntime,
  hostedRuntimeProvisioningSql,
  isReviewedClientMailboxContractBridge,
  runHostedDatabaseProvisioningCli,
  sslEnforcementIsEnabled,
  verifyHostedMigrationState,
  verifyHostedReleaseCompatibility,
  verifyHostedProject,
  verifySendingReleaseOperatorBoundary,
  verifySslEnforcement,
} from "./provision-hosted-database.js";

const projectRef = "abcdefghijklmnopqrst";
const organizationId = "bcdefghijklmnopqrstu";
const directUrl = `postgresql://postgres.${projectRef}:owner-secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres?sslmode=require`;

const config: HostedDatabaseProvisioningConfig = Object.freeze({
  directUrl,
  environment: "staging",
  organizationId,
  projectRef,
  region: "us-east-1",
  slot: "blue",
  web: Object.freeze({
    connectionString: `postgresql://provena_web_login_blue.${projectRef}:web-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    login: "provena_web_login_blue",
    password: "web-secret",
    runtime: "web",
  }),
  worker: Object.freeze({
    connectionString: `postgresql://provena_worker_login_blue.${projectRef}:worker-secret@aws-0-us-east-1.pooler.supabase.com:6543/postgres?sslmode=require`,
    login: "provena_worker_login_blue",
    password: "worker-secret",
    runtime: "worker",
  }),
});

const validSendingReleaseOperatorBoundary = Object.freeze({
  any_schema_create: false,
  app_schema_create: false,
  app_schema_usage: false,
  authority_read_acl_grants: [
    "private.current_sending_release_authority(uuid, text)=provena_worker:false",
  ],
  authority_read_forbidden_execute_count: 0,
  authority_read_operator_execute: false,
  authority_read_worker_execute: true,
  direct_ledger_privilege_count: 0,
  effect_admission_acl_grants: [
    "private.admit_sending_release_effect(uuid, uuid, bigint, uuid, bigint, text, uuid)=provena_worker:false",
  ],
  effect_admission_forbidden_execute_count: 0,
  effect_admission_operator_execute: false,
  effect_admission_worker_execute: true,
  explicit_set_membership_count: 1,
  incoming_membership_count: 1,
  operator_owned_function_count: 0,
  operator_owned_ledger_count: 0,
  outgoing_membership_count: 0,
  platform_admin_membership_count: 0,
  private_schema_create: false,
  private_schema_usage: true,
  role_bypass_rls: false,
  role_can_login: false,
  role_connection_limit: -1,
  role_create_database: false,
  role_create_role: false,
  role_inherit: false,
  role_replication: false,
  role_superuser: false,
  unexpected_incoming_membership_count: 0,
  write_function_acl_grants: [
    "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)=provena_release_operator:false",
    "private.record_sending_release_capability_evidence(uuid, text, text, text[], timestamp with time zone, timestamp with time zone, text, uuid, uuid)=provena_release_operator:false",
    "private.revoke_sending_release_authorization(uuid, uuid, text, uuid, uuid)=provena_release_operator:false",
  ],
  write_function_forbidden_execute_count: 0,
  write_function_operator_execute_count: 3,
});

function sendingReleaseOperatorClient(
  overrides: Readonly<Record<string, unknown>> = {},
): Client {
  return {
    query: async () => ({
      rows: [{ ...validSendingReleaseOperatorBoundary, ...overrides }],
    }),
  } as unknown as Client;
}

test("accepts the exact hosted sending release operator boundary", async () => {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [validSendingReleaseOperatorBoundary] };
    },
  } as unknown as Client;

  await assert.doesNotReject(() =>
    verifySendingReleaseOperatorBoundary(client),
  );
  assert.equal(queries.length, 1);
  assert.match(queries[0]!, /^select/u);
  assert.doesNotMatch(queries[0]!, /\b(?:alter|create|grant)\s+role\b/iu);
});

test("accepts the additional Supabase platform-admin membership edge", async () => {
  await assert.doesNotReject(() =>
    verifySendingReleaseOperatorBoundary(
      sendingReleaseOperatorClient({
        incoming_membership_count: 2,
        platform_admin_membership_count: 1,
      }),
    ),
  );
});

test("rejects unsafe sending release operator attributes", async () => {
  for (const overrides of [
    { role_can_login: true },
    { role_superuser: true },
    { role_create_database: true },
    { role_create_role: true },
    { role_inherit: true },
    { role_replication: true },
    { role_bypass_rls: true },
    { role_connection_limit: 0 },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

test("rejects unexpected sending release operator memberships", async () => {
  for (const overrides of [
    { explicit_set_membership_count: 0, incoming_membership_count: 0 },
    { incoming_membership_count: 2 },
    { incoming_membership_count: 3, platform_admin_membership_count: 2 },
    { incoming_membership_count: 2, platform_admin_membership_count: 0 },
    { incoming_membership_count: 1, platform_admin_membership_count: 1 },
    { unexpected_incoming_membership_count: 1 },
    { outgoing_membership_count: 1 },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

test("rejects excessive sending release operator schema or ledger access", async () => {
  for (const overrides of [
    { private_schema_usage: false },
    { private_schema_create: true },
    { app_schema_usage: true },
    { app_schema_create: true },
    { any_schema_create: true },
    { direct_ledger_privilege_count: 1 },
    { operator_owned_ledger_count: 1 },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

test("rejects missing or excessive sending release operator function access", async () => {
  const exact = validSendingReleaseOperatorBoundary.write_function_acl_grants;
  for (const write_function_acl_grants of [
    exact.slice(1),
    [
      ...exact,
      "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)=PUBLIC:false",
    ],
    [
      ...exact,
      "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)=provena_web:false",
    ],
    [
      ...exact,
      "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)=provena_worker:false",
    ],
    [
      ...exact,
      "private.authorize_sending_release(uuid, uuid, text, timestamp with time zone, timestamp with time zone, uuid, uuid)=unexpected_release_role:false",
    ],
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient({ write_function_acl_grants }),
      ),
    );
  }
  for (const overrides of [
    { operator_owned_function_count: 1 },
    { write_function_forbidden_execute_count: 1 },
    { write_function_operator_execute_count: 2 },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

test("requires the authority read function to remain worker-only", async () => {
  for (const overrides of [
    { authority_read_acl_grants: [] },
    {
      authority_read_acl_grants: [
        ...validSendingReleaseOperatorBoundary.authority_read_acl_grants,
        "private.current_sending_release_authority(uuid, text)=PUBLIC:false",
      ],
    },
    { authority_read_forbidden_execute_count: 1 },
    { authority_read_operator_execute: true },
    { authority_read_worker_execute: false },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

test("requires effect admission to remain worker-only", async () => {
  for (const overrides of [
    { effect_admission_acl_grants: [] },
    {
      effect_admission_acl_grants: [
        ...validSendingReleaseOperatorBoundary.effect_admission_acl_grants,
        "private.admit_sending_release_effect(uuid, uuid, bigint, uuid, bigint, text, uuid)=PUBLIC:false",
      ],
    },
    { effect_admission_forbidden_execute_count: 1 },
    { effect_admission_operator_execute: true },
    { effect_admission_worker_execute: false },
  ]) {
    await assert.rejects(() =>
      verifySendingReleaseOperatorBoundary(
        sendingReleaseOperatorClient(overrides),
      ),
    );
  }
});

function projectOutput(
  overrides: Readonly<Record<string, unknown>> = {},
): string {
  return JSON.stringify([
    {
      database: { postgres_engine: "17" },
      id: projectRef,
      organization_id: organizationId,
      region: "us-east-1",
      status: "ACTIVE_HEALTHY",
      ...overrides,
    },
  ]);
}

const sslOutput = JSON.stringify({
  appliedSuccessfully: true,
  currentConfig: { database: true },
});
const inventory: readonly MigrationFile[] = Object.freeze([
  Object.freeze({
    filename: "20260827114317_create_database_foundations.sql",
    name: "create_database_foundations",
    statements: Object.freeze(["select 1"]),
    version: "20260827114317",
  }),
  Object.freeze({
    filename: "20260828111059_add_staged_schema_compatibility.sql",
    name: "add_staged_schema_compatibility",
    statements: Object.freeze(["select 2"]),
    version: "20260828111059",
  }),
  Object.freeze({
    filename: "20260828115502_enable_production_backups.sql",
    name: "enable_production_backups",
    statements: Object.freeze(["select 3"]),
    version: "20260828115502",
  }),
  Object.freeze({
    filename: "20260830020852_create_v1_product_schema_baseline.sql",
    name: "create_v1_product_schema_baseline",
    statements: Object.freeze(["select 4"]),
    version: "20260830020852",
  }),
  Object.freeze({
    filename: "20260830094041_activate_auth_member_admission.sql",
    name: "activate_auth_member_admission",
    statements: Object.freeze(["select 5"]),
    version: "20260830094041",
  }),
  Object.freeze({
    filename: "20260830115000_manage_member_allowlist.sql",
    name: "manage_member_allowlist",
    statements: Object.freeze(["select 6"]),
    version: "20260830115000",
  }),
  Object.freeze({
    filename: "20260830215826_activate_candidate_pipeline_transitions.sql",
    name: "activate_candidate_pipeline_transitions",
    statements: Object.freeze(["select 7"]),
    version: "20260830215826",
  }),
  Object.freeze({
    filename: "20260830224500_add_review_evidence_and_company_facts.sql",
    name: "add_review_evidence_and_company_facts",
    statements: Object.freeze(["select 8"]),
    version: "20260830224500",
  }),
  Object.freeze({
    filename: "20260831071531_activate_sending_infrastructure_readiness.sql",
    name: "activate_sending_infrastructure_readiness",
    statements: Object.freeze(["select 9"]),
    version: "20260831071531",
  }),
  Object.freeze({
    filename: "20260831213321_activate_company_suppression.sql",
    name: "activate_company_suppression",
    statements: Object.freeze(["select 10"]),
    version: "20260831213321",
  }),
  Object.freeze({
    filename: "20260831235929_activate_company_page_reads.sql",
    name: "activate_company_page_reads",
    statements: Object.freeze(["select 11"]),
    version: "20260831235929",
  }),
  Object.freeze({
    filename: "20260901010242_assign_sending_inboxes_to_roles.sql",
    name: "assign_sending_inboxes_to_roles",
    statements: Object.freeze(["select 12"]),
    version: "20260901010242",
  }),
  Object.freeze({
    filename: "20260901011636_expose_inbox_assignment_to_the_loader.sql",
    name: "expose_inbox_assignment_to_the_loader",
    statements: Object.freeze(["select 13"]),
    version: "20260901011636",
  }),
  Object.freeze({
    filename: "20260901090000_activate_role_dashboard_reads.sql",
    name: "activate_role_dashboard_reads",
    statements: Object.freeze(["select 14"]),
    version: "20260901090000",
  }),
  Object.freeze({
    filename: "20260901120000_create_role_draft.sql",
    name: "create_role_draft",
    statements: Object.freeze(["select 15"]),
    version: "20260901120000",
  }),
  Object.freeze({
    filename: "20260901150000_add_role_jd_url_intake.sql",
    name: "add_role_jd_url_intake",
    statements: Object.freeze(["select 16"]),
    version: "20260901150000",
  }),
  Object.freeze({
    filename: "20260901180000_create_roles_with_inline_companies.sql",
    name: "create_roles_with_inline_companies",
    statements: Object.freeze(["select 17"]),
    version: "20260901180000",
  }),
  Object.freeze({
    filename: "20260901205459_provider_reported_daily_cap.sql",
    name: "provider_reported_daily_cap",
    statements: Object.freeze(["select 18"]),
    version: "20260901205459",
  }),
  Object.freeze({
    filename: "20260901213257_free_inbox_local_parts.sql",
    name: "free_inbox_local_parts",
    statements: Object.freeze(["select 19"]),
    version: "20260901213257",
  }),
  Object.freeze({
    filename: "20260902004107_role_owned_sending.sql",
    name: "role_owned_sending",
    statements: Object.freeze(["select 20"]),
    version: "20260902004107",
  }),
  Object.freeze({
    filename: "20260902043251_freeze_sent_sender_identity.sql",
    name: "freeze_sent_sender_identity",
    statements: Object.freeze(["select 21"]),
    version: "20260902043251",
  }),
  Object.freeze({
    filename: "20260902120000_activate_role_brain_transcript_intake.sql",
    name: "activate_role_brain_transcript_intake",
    statements: Object.freeze(["select 22"]),
    version: "20260902120000",
  }),
  Object.freeze({
    filename: "20260902150000_activate_role_brain_generation.sql",
    name: "activate_role_brain_generation",
    statements: Object.freeze(["select 23"]),
    version: "20260902150000",
  }),
  Object.freeze({
    filename: "20260902170007_activate_role_brain_review.sql",
    name: "activate_role_brain_review",
    statements: Object.freeze(["select 24"]),
    version: "20260902170007",
  }),
  Object.freeze({
    filename: "20260902200000_activate_role_brain_weekly_diffs.sql",
    name: "activate_role_brain_weekly_diffs",
    statements: Object.freeze(["select 25"]),
    version: "20260902200000",
  }),
  Object.freeze({
    filename: "20260903000639_generalize_outbox_dispatch.sql",
    name: "generalize_outbox_dispatch",
    statements: Object.freeze(["select 26"]),
    version: "20260903000639",
  }),
  Object.freeze({
    filename: "20260903022653_provider_effect_store.sql",
    name: "provider_effect_store",
    statements: Object.freeze(["select 27"]),
    version: "20260903022653",
  }),
  Object.freeze({
    filename: "20260903031043_mailbox_person_name.sql",
    name: "mailbox_person_name",
    statements: Object.freeze(["select 28"]),
    version: "20260903031043",
  }),
  Object.freeze({
    filename: "20260903045345_instantly_warmup_sync.sql",
    name: "instantly_warmup_sync",
    statements: Object.freeze(["select 29"]),
    version: "20260903045345",
  }),
  Object.freeze({
    filename: "20260903064156_instantly_provisioning.sql",
    name: "instantly_provisioning",
    statements: Object.freeze(["select 30"]),
    version: "20260903064156",
  }),
  Object.freeze({
    filename: "20260903230000_activate_company_brain_generation.sql",
    name: "activate_company_brain_generation",
    statements: Object.freeze(["select 31"]),
    version: "20260903230000",
  }),
  Object.freeze({
    filename: "20260904000000_activate_company_brain_reads.sql",
    name: "activate_company_brain_reads",
    statements: Object.freeze(["select 32"]),
    version: "20260904000000",
  }),
  Object.freeze({
    filename: "20260904010000_activate_company_brain_recovery.sql",
    name: "activate_company_brain_recovery",
    statements: Object.freeze(["select 33"]),
    version: "20260904010000",
  }),
  Object.freeze({
    filename: "20260904020000_activate_company_brain_edits.sql",
    name: "activate_company_brain_edits",
    statements: Object.freeze(["select 34"]),
    version: "20260904020000",
  }),
  Object.freeze({
    filename: "20260904030000_activate_company_brain_refresh.sql",
    name: "activate_company_brain_refresh",
    statements: Object.freeze(["select 35"]),
    version: "20260904030000",
  }),
  Object.freeze({
    filename: "20260904040000_add_role_sending_mailbox.sql",
    name: "add_role_sending_mailbox",
    statements: Object.freeze(["select 36"]),
    version: "20260904040000",
  }),
  Object.freeze({
    filename: "20260904040001_activate_strategy_generation.sql",
    name: "activate_strategy_generation",
    statements: Object.freeze(["select 37"]),
    version: "20260904040001",
  }),
  Object.freeze({
    filename: "20260904050000_sending_card_commands.sql",
    name: "sending_card_commands",
    statements: Object.freeze(["select 38"]),
    version: "20260904050000",
  }),
  Object.freeze({
    filename: "20260904050001_fix_strategy_workspace_prerequisites.sql",
    name: "fix_strategy_workspace_prerequisites",
    statements: Object.freeze(["select 39"]),
    version: "20260904050001",
  }),
  Object.freeze({
    filename: "20260904060000_sending_connection_summary.sql",
    name: "sending_connection_summary",
    statements: Object.freeze(["select 40"]),
    version: "20260904060000",
  }),
  Object.freeze({
    filename: "20260904060001_activate_strategy_review.sql",
    name: "activate_strategy_review",
    statements: Object.freeze(["select 41"]),
    version: "20260904060001",
  }),
  Object.freeze({
    filename: "20260904070000_mailbox_title.sql",
    name: "mailbox_title",
    statements: Object.freeze(["select 42"]),
    version: "20260904070000",
  }),
  Object.freeze({
    filename: "20260904070001_activate_strategy_agent.sql",
    name: "activate_strategy_agent",
    statements: Object.freeze(["select 43"]),
    version: "20260904070001",
  }),
  Object.freeze({
    filename: "20260904080000_launch_gate_requires_sequence.sql",
    name: "launch_gate_requires_sequence",
    statements: Object.freeze(["select 44"]),
    version: "20260904080000",
  }),
  Object.freeze({
    filename: "20260904080001_seed_strategy_openai_prompts.sql",
    name: "seed_strategy_openai_prompts",
    statements: Object.freeze(["select 45"]),
    version: "20260904080001",
  }),
  Object.freeze({
    filename: "20260904090000_fix_strategy_agent_grounding.sql",
    name: "fix_strategy_agent_grounding",
    statements: Object.freeze(["select 46"]),
    version: "20260904090000",
  }),
  Object.freeze({
    filename: "20260904100000_campaign_sequence_persistence.sql",
    name: "campaign_sequence_persistence",
    statements: Object.freeze(["select 47"]),
    version: "20260904100000",
  }),
  Object.freeze({
    filename: "20260904110000_campaign_sequence_history.sql",
    name: "campaign_sequence_history",
    statements: Object.freeze(["select 48"]),
    version: "20260904110000",
  }),
  Object.freeze({
    filename: "20260904120000_campaign_client_review.sql",
    name: "campaign_client_review",
    statements: Object.freeze(["select 49"]),
    version: "20260904120000",
  }),
  Object.freeze({
    filename: "20260904130000_activate_campaign_copy_drafting.sql",
    name: "activate_campaign_copy_drafting",
    statements: Object.freeze(["select 50"]),
    version: "20260904130000",
  }),
  Object.freeze({
    filename: "20260904140000_campaign_redraft_feedback.sql",
    name: "campaign_redraft_feedback",
    statements: Object.freeze(["select 51"]),
    version: "20260904140000",
  }),
  Object.freeze({
    filename: "20260904150000_auto_draft_on_brain_approval.sql",
    name: "auto_draft_on_brain_approval",
    statements: Object.freeze(["select 52"]),
    version: "20260904150000",
  }),
  Object.freeze({
    filename: "20260904160000_sequence_link_inserts.sql",
    name: "sequence_link_inserts",
    statements: Object.freeze(["select 53"]),
    version: "20260904160000",
  }),
  Object.freeze({
    filename: "20260904170000_expand_role_brain_provider_failures.sql",
    name: "expand_role_brain_provider_failures",
    statements: Object.freeze(["select 54"]),
    version: "20260904170000",
  }),
  Object.freeze({
    filename: "20260904180000_recover_role_brain_generation.sql",
    name: "recover_role_brain_generation",
    statements: Object.freeze(["select 55"]),
    version: "20260904180000",
  }),
  Object.freeze({
    filename: "20260904190000_add_role_brain_diff_attempt_lineage.sql",
    name: "add_role_brain_diff_attempt_lineage",
    statements: Object.freeze(["select 56"]),
    version: "20260904190000",
  }),
  Object.freeze({
    filename: "20260904200000_fence_role_brain_diff_workers.sql",
    name: "fence_role_brain_diff_workers",
    statements: Object.freeze(["select 57"]),
    version: "20260904200000",
  }),
  Object.freeze({
    filename: "20260904210000_recover_role_brain_diff_attempts.sql",
    name: "recover_role_brain_diff_attempts",
    statements: Object.freeze(["select 58"]),
    version: "20260904210000",
  }),
  Object.freeze({
    filename: "20260904220000_enforce_company_brain_outbox_causation.sql",
    name: "enforce_company_brain_outbox_causation",
    statements: Object.freeze(["select 59"]),
    version: "20260904220000",
  }),
  Object.freeze({
    filename: "20260905190000_seed_strategy_generation_prompt_v2.sql",
    name: "seed_strategy_generation_prompt_v2",
    statements: Object.freeze(["select 60"]),
    version: "20260905190000",
  }),
  Object.freeze({
    filename: "20260905202000_seed_strategy_generation_prompt_v3.sql",
    name: "seed_strategy_generation_prompt_v3",
    statements: Object.freeze(["select 61"]),
    version: "20260905202000",
  }),
  Object.freeze({
    filename: "20260905211702_seed_strategy_agent_prompt_v2.sql",
    name: "seed_strategy_agent_prompt_v2",
    statements: Object.freeze(["select 62"]),
    version: "20260905211702",
  }),
  Object.freeze({
    filename: "20260906000000_seed_strategy_generation_prompt_v4.sql",
    name: "seed_strategy_generation_prompt_v4",
    statements: Object.freeze(["select 63"]),
    version: "20260906000000",
  }),
  Object.freeze({
    filename: "20260906064416_seed_strategy_generation_prompt_v5.sql",
    name: "seed_strategy_generation_prompt_v5",
    statements: Object.freeze(["select 64"]),
    version: "20260906064416",
  }),
  Object.freeze({
    filename: "20260906070000_project_role_intake_setup.sql",
    name: "project_role_intake_setup",
    statements: Object.freeze(["select 65"]),
    version: "20260906070000",
  }),
  Object.freeze({
    filename: "20260907020840_member_blocked_reason.sql",
    name: "member_blocked_reason",
    statements: Object.freeze(["select 66"]),
    version: "20260907020840",
  }),
  Object.freeze({
    filename: "20260907023923_publish_campaign_members.sql",
    name: "publish_campaign_members",
    statements: Object.freeze(["select 67"]),
    version: "20260907023923",
  }),
  Object.freeze({
    filename: "20260907045029_improve_strategy_filter_coverage.sql",
    name: "improve_strategy_filter_coverage",
    statements: Object.freeze(["select 68"]),
    version: "20260907045029",
  }),
  Object.freeze({
    filename: "20260907051537_launch_requires_verified_email.sql",
    name: "launch_requires_verified_email",
    statements: Object.freeze(["select 69"]),
    version: "20260907051537",
  }),
  Object.freeze({
    filename: "20260907053807_contact_enrichment_ledger.sql",
    name: "contact_enrichment_ledger",
    statements: Object.freeze(["select 70"]),
    version: "20260907053807",
  }),
  Object.freeze({
    filename: "20260907085155_provider_connection_probe_crust.sql",
    name: "provider_connection_probe_crust",
    statements: Object.freeze(["select 71"]),
    version: "20260907085155",
  }),
  Object.freeze({
    filename: "20260907103253_heyreach_export.sql",
    name: "heyreach_export",
    statements: Object.freeze(["select 72"]),
    version: "20260907103253",
  }),
  Object.freeze({
    filename: "20260907221500_contact_invalidation.sql",
    name: "contact_invalidation",
    statements: Object.freeze(["select 73"]),
    version: "20260907221500",
  }),
  Object.freeze({
    filename: "20260908010000_sending_policy_and_ledger.sql",
    name: "sending_policy_and_ledger",
    statements: Object.freeze(["select 74"]),
    version: "20260908010000",
  }),
  Object.freeze({
    filename: "20260908020000_provider_campaigns_and_launch_intents.sql",
    name: "provider_campaigns_and_launch_intents",
    statements: Object.freeze(["select 75"]),
    version: "20260908020000",
  }),
  Object.freeze({
    filename: "20260908020500_share_crust_capability_controls.sql",
    name: "share_crust_capability_controls",
    statements: Object.freeze(["select 76"]),
    version: "20260908020500",
  }),
  Object.freeze({
    filename: "20260908021000_contact_enrichment_correctness.sql",
    name: "contact_enrichment_correctness",
    statements: Object.freeze(["select 77"]),
    version: "20260908021000",
  }),
  Object.freeze({
    filename: "20260908022000_campaign_sequence_audit_fixes.sql",
    name: "campaign_sequence_audit_fixes",
    statements: Object.freeze(["select 78"]),
    version: "20260908022000",
  }),
  Object.freeze({
    filename: "20260908023000_recover_inactive_campaign_launch.sql",
    name: "recover_inactive_campaign_launch",
    statements: Object.freeze(["select 79"]),
    version: "20260908023000",
  }),
  Object.freeze({
    filename: "20260908024000_publish_heyreach_export_count.sql",
    name: "publish_heyreach_export_count",
    statements: Object.freeze(["select 80"]),
    version: "20260908024000",
  }),
  Object.freeze({
    filename: "20260908030000_sequence_release.sql",
    name: "sequence_release",
    statements: Object.freeze(["select 81"]),
    version: "20260908030000",
  }),
  Object.freeze({
    filename:
      "20260908040000_suppression_cascade_and_triggered_suppression.sql",
    name: "suppression_cascade_and_triggered_suppression",
    statements: Object.freeze(["select 82"]),
    version: "20260908040000",
  }),
  Object.freeze({
    filename: "20260908050000_webhook_intake_and_observations.sql",
    name: "webhook_intake_and_observations",
    statements: Object.freeze(["select 83"]),
    version: "20260908050000",
  }),
  Object.freeze({
    filename: "20260908060000_release_worker_recovery.sql",
    name: "release_worker_recovery",
    statements: Object.freeze(["select 84"]),
    version: "20260908060000",
  }),
  Object.freeze({
    filename: "20260908061000_release_worker_settlement.sql",
    name: "release_worker_settlement",
    statements: Object.freeze(["select 85"]),
    version: "20260908061000",
  }),
  Object.freeze({
    filename: "20260908062000_sending_day_authorization_runtime.sql",
    name: "sending_day_authorization_runtime",
    statements: Object.freeze(["select 86"]),
    version: "20260908062000",
  }),
  Object.freeze({
    filename: "20260908063000_sending_history_runtime_ports.sql",
    name: "sending_history_runtime_ports",
    statements: Object.freeze(["select 87"]),
    version: "20260908063000",
  }),
  Object.freeze({
    filename: "20260908064000_inbound_observation_route.sql",
    name: "inbound_observation_route",
    statements: Object.freeze(["select 88"]),
    version: "20260908064000",
  }),
  Object.freeze({
    filename: "20260908065000_member_sending_facets.sql",
    name: "member_sending_facets",
    statements: Object.freeze(["select 89"]),
    version: "20260908065000",
  }),
  Object.freeze({
    filename: "20260908070000_publish_member_export_lineage.sql",
    name: "publish_member_export_lineage",
    statements: Object.freeze(["select 90"]),
    version: "20260908070000",
  }),
  Object.freeze({
    filename: "20260908071000_sending_webhook_recovery.sql",
    name: "sending_webhook_recovery",
    statements: Object.freeze(["select 91"]),
    version: "20260908071000",
  }),
  Object.freeze({
    filename: "20260908072000_sending_provider_state_recovery.sql",
    name: "sending_provider_state_recovery",
    statements: Object.freeze(["select 92"]),
    version: "20260908072000",
  }),
  Object.freeze({
    filename: "20260908073000_campaign_sending_state_read.sql",
    name: "campaign_sending_state_read",
    statements: Object.freeze(["select 93"]),
    version: "20260908073000",
  }),
  Object.freeze({
    filename: "20260908074000_settings_sending_health.sql",
    name: "settings_sending_health",
    statements: Object.freeze(["select 94"]),
    version: "20260908074000",
  }),
  Object.freeze({
    filename: "20260908094100_make_strategy_executable_on_crust.sql",
    name: "make_strategy_executable_on_crust",
    statements: Object.freeze(["select 95"]),
    version: "20260908094100",
  }),
  Object.freeze({
    filename: "20260908094853_seed_strategy_filters_v2_prompts.sql",
    name: "seed_strategy_filters_v2_prompts",
    statements: Object.freeze(["select 96"]),
    version: "20260908094853",
  }),
  Object.freeze({
    filename:
      "20260908111224_settle_claimed_strategy_after_prompt_retirement.sql",
    name: "settle_claimed_strategy_after_prompt_retirement",
    statements: Object.freeze(["select 97"]),
    version: "20260908111224",
  }),
  Object.freeze({
    filename: "20260908170000_fix_strategy_workspace_filters_v2_state.sql",
    name: "fix_strategy_workspace_filters_v2_state",
    statements: Object.freeze(["select 98"]),
    version: "20260908170000",
  }),
  Object.freeze({
    filename: "20260908180000_activate_sourcing_run_requests.sql",
    name: "activate_sourcing_run_requests",
    statements: Object.freeze(["select 99"]),
    version: "20260908180000",
  }),
  Object.freeze({
    filename: "20260908230655_activate_sourcing_search_retrieval.sql",
    name: "activate_sourcing_search_retrieval",
    statements: Object.freeze(["select 100"]),
    version: "20260908230655",
  }),
  Object.freeze({
    filename: "20260908235500_activate_sourcing_safe_surface.sql",
    name: "activate_sourcing_safe_surface",
    statements: Object.freeze(["select 101"]),
    version: "20260908235500",
  }),
  Object.freeze({
    filename: "20260909010000_activate_candidate_scoring.sql",
    name: "activate_candidate_scoring",
    statements: Object.freeze(["select 102"]),
    version: "20260909010000",
  }),
  Object.freeze({
    filename: "20260909120000_finish_sourcing_batches.sql",
    name: "finish_sourcing_batches",
    statements: Object.freeze(["select 103"]),
    version: "20260909120000",
  }),
  Object.freeze({
    filename: "20260909130000_show_sourcing_run_results.sql",
    name: "show_sourcing_run_results",
    statements: Object.freeze(["select 104"]),
    version: "20260909130000",
  }),
  Object.freeze({
    filename: "20260909140000_candidate_imports.sql",
    name: "candidate_imports",
    statements: Object.freeze(["select 105"]),
    version: "20260909140000",
  }),
  Object.freeze({
    filename: "20260909150000_strategy_expansion.sql",
    name: "strategy_expansion",
    statements: Object.freeze(["select 106"]),
    version: "20260909150000",
  }),
  Object.freeze({
    filename: "20260909160000_strategy_feedback_review.sql",
    name: "strategy_feedback_review",
    statements: Object.freeze(["select 107"]),
    version: "20260909160000",
  }),
  Object.freeze({
    filename: "20260909170000_sourcing_workflow_acceptance.sql",
    name: "sourcing_workflow_acceptance",
    statements: Object.freeze(["select 108"]),
    version: "20260909170000",
  }),
  Object.freeze({
    filename: "20260909180000_sourcing_account_acceptance.sql",
    name: "sourcing_account_acceptance",
    statements: Object.freeze(["select 109"]),
    version: "20260909180000",
  }),
  Object.freeze({
    filename: "20260909190000_local_outreach_acceptance_ledger.sql",
    name: "local_outreach_acceptance_ledger",
    statements: Object.freeze(["select 110"]),
    version: "20260909190000",
  }),
  Object.freeze({
    filename: "20260910120000_activate_local_outreach_acceptance_ledger.sql",
    name: "activate_local_outreach_acceptance_ledger",
    statements: Object.freeze(["select 111"]),
    version: "20260910120000",
  }),
  Object.freeze({
    filename: "20260910192241_recover_strategy_after_prompt_retirement.sql",
    name: "recover_strategy_after_prompt_retirement",
    statements: Object.freeze(["select 112"]),
    version: "20260910192241",
  }),
  Object.freeze({
    filename: "20260910201641_ground_candidate_scoring_evidence.sql",
    name: "ground_candidate_scoring_evidence",
    statements: Object.freeze(["select 113"]),
    version: "20260910201641",
  }),
  Object.freeze({
    filename: "20260910202116_allow_review_after_terminal_sourcing_runs.sql",
    name: "allow_review_after_terminal_sourcing_runs",
    statements: Object.freeze(["select 114"]),
    version: "20260910202116",
  }),
  Object.freeze({
    filename: "20260910202602_admit_sourcing_after_reviewed_terminal_runs.sql",
    name: "admit_sourcing_after_reviewed_terminal_runs",
    statements: Object.freeze(["select 115"]),
    version: "20260910202602",
  }),
  Object.freeze({
    filename: "20260910205356_respect_acknowledged_scoring_queue.sql",
    name: "respect_acknowledged_scoring_queue",
    statements: Object.freeze(["select 116"]),
    version: "20260910205356",
  }),
  Object.freeze({
    filename: "20260911120000_seed_strategy_retrieval_boundary_prompts.sql",
    name: "seed_strategy_retrieval_boundary_prompts",
    statements: Object.freeze(["select 117"]),
    version: "20260911120000",
  }),
  Object.freeze({
    filename: "20260911120100_strategy_pool_probe_and_retrieval_sort.sql",
    name: "strategy_pool_probe_and_retrieval_sort",
    statements: Object.freeze(["select 118"]),
    version: "20260911120100",
  }),
  Object.freeze({
    filename: "20260911140000_employer_facts_and_company_events.sql",
    name: "employer_facts_and_company_events",
    statements: Object.freeze(["select 119"]),
    version: "20260911140000",
  }),
  Object.freeze({
    filename: "20260911150000_sourcing_profile_evidence_v2.sql",
    name: "sourcing_profile_evidence_v2",
    statements: Object.freeze(["select 120"]),
    version: "20260911150000",
  }),
  Object.freeze({
    filename: "20260911151000_candidate_scoring_policy_v2.sql",
    name: "candidate_scoring_policy_v2",
    statements: Object.freeze(["select 121"]),
    version: "20260911151000",
  }),
  Object.freeze({
    filename: "20260911160000_strategy_filters_v3_contract.sql",
    name: "strategy_filters_v3_contract",
    statements: Object.freeze(["select 122"]),
    version: "20260911160000",
  }),
  Object.freeze({
    filename: "20260911160100_seed_strategy_filters_v3_prompts.sql",
    name: "seed_strategy_filters_v3_prompts",
    statements: Object.freeze(["select 123"]),
    version: "20260911160100",
  }),
  Object.freeze({
    filename: "20260911161000_employer_facts_live_shape_and_company_proof.sql",
    name: "employer_facts_live_shape_and_company_proof",
    statements: Object.freeze(["select 124"]),
    version: "20260911161000",
  }),
  Object.freeze({
    filename: "20260911170000_candidate_evidence_classifier_v2.sql",
    name: "candidate_evidence_classifier_v2",
    statements: Object.freeze(["select 125"]),
    version: "20260911170000",
  }),
  Object.freeze({
    filename: "20260911171000_sourcing_signal_probes.sql",
    name: "sourcing_signal_probes",
    statements: Object.freeze(["select 126"]),
    version: "20260911171000",
  }),
  Object.freeze({
    filename: "20260911172000_candidate_receptivity_signals.sql",
    name: "candidate_receptivity_signals",
    statements: Object.freeze(["select 127"]),
    version: "20260911172000",
  }),
  Object.freeze({
    filename: "20260912110000_regenerate_strategy_under_newer_prompt.sql",
    name: "regenerate_strategy_under_newer_prompt",
    statements: Object.freeze(["select 128"]),
    version: "20260912110000",
  }),
  Object.freeze({
    filename: "20260912120000_strategy_filters_v3_routes.sql",
    name: "strategy_filters_v3_routes",
    statements: Object.freeze(["select 129"]),
    version: "20260912120000",
  }),
  Object.freeze({
    filename: "20260912120100_sourcing_run_routes.sql",
    name: "sourcing_run_routes",
    statements: Object.freeze(["select 130"]),
    version: "20260912120100",
  }),
  Object.freeze({
    filename: "20260912120200_strategy_generation_refinement.sql",
    name: "strategy_generation_refinement",
    statements: Object.freeze(["select 131"]),
    version: "20260912120200",
  }),
  Object.freeze({
    filename: "20260912120300_seed_strategy_route_prompts.sql",
    name: "seed_strategy_route_prompts",
    statements: Object.freeze(["select 132"]),
    version: "20260912120300",
  }),
  Object.freeze({
    filename: "20260912121000_sourcing_run_hard_exclusion_check.sql",
    name: "sourcing_run_hard_exclusion_check",
    statements: Object.freeze(["select 133"]),
    version: "20260912121000",
  }),
  Object.freeze({
    filename: "20260912122000_keep_crust_account_proof_current.sql",
    name: "keep_crust_account_proof_current",
    statements: Object.freeze(["select 134"]),
    version: "20260912122000",
  }),
  Object.freeze({
    filename: "20260912140000_strategy_filters_v3_ranked_routes.sql",
    name: "strategy_filters_v3_ranked_routes",
    statements: Object.freeze(["select 135"]),
    version: "20260912140000",
  }),
  Object.freeze({
    filename: "20260912140100_sourcing_ranked_routes.sql",
    name: "sourcing_ranked_routes",
    statements: Object.freeze(["select 136"]),
    version: "20260912140100",
  }),
  Object.freeze({
    filename: "20260912140200_seed_strategy_ranked_route_prompts.sql",
    name: "seed_strategy_ranked_route_prompts",
    statements: Object.freeze(["select 137"]),
    version: "20260912140200",
  }),
  Object.freeze({
    filename: "20260912160000_candidate_evaluation_stages.sql",
    name: "candidate_evaluation_stages",
    statements: Object.freeze(["select 138"]),
    version: "20260912160000",
  }),
  Object.freeze({
    filename: "20260912161000_sourcing_top_k_enrichment.sql",
    name: "sourcing_top_k_enrichment",
    statements: Object.freeze(["select 139"]),
    version: "20260912161000",
  }),
  Object.freeze({
    filename: "20260912162000_seed_candidate_scoring_prompt_v5.sql",
    name: "seed_candidate_scoring_prompt_v5",
    statements: Object.freeze(["select 140"]),
    version: "20260912162000",
  }),
  Object.freeze({
    filename: "20260912170000_strategy_company_cohort_routes.sql",
    name: "strategy_company_cohort_routes",
    statements: Object.freeze(["select 141"]),
    version: "20260912170000",
  }),
  Object.freeze({
    filename: "20260912170100_sourcing_run_route_cohorts.sql",
    name: "sourcing_run_route_cohorts",
    statements: Object.freeze(["select 142"]),
    version: "20260912170100",
  }),
  Object.freeze({
    filename: "20260912170200_seed_strategy_company_cohort_prompts.sql",
    name: "seed_strategy_company_cohort_prompts",
    statements: Object.freeze(["select 143"]),
    version: "20260912170200",
  }),
  Object.freeze({
    filename: "20260912173000_candidate_scoring_input_too_large.sql",
    name: "candidate_scoring_input_too_large",
    statements: Object.freeze(["select 144"]),
    version: "20260912173000",
  }),
  Object.freeze({
    filename: "20260912173100_sourcing_results_route_pools.sql",
    name: "sourcing_results_route_pools",
    statements: Object.freeze(["select 145"]),
    version: "20260912173100",
  }),
  Object.freeze({
    filename: "20260912173200_candidate_signal_policy_v2.sql",
    name: "candidate_signal_policy_v2",
    statements: Object.freeze(["select 146"]),
    version: "20260912173200",
  }),
  Object.freeze({
    filename: "20260912173300_candidate_evidence_classifier_v3.sql",
    name: "candidate_evidence_classifier_v3",
    statements: Object.freeze(["select 147"]),
    version: "20260912173300",
  }),
  Object.freeze({
    filename: "20260912174000_strategy_route_pools_and_preflight_progress.sql",
    name: "strategy_route_pools_and_preflight_progress",
    statements: Object.freeze(["select 148"]),
    version: "20260912174000",
  }),
  Object.freeze({
    filename: "20260912180000_seed_strategy_search_resolvable_prompts.sql",
    name: "seed_strategy_search_resolvable_prompts",
    statements: Object.freeze(["select 149"]),
    version: "20260912180000",
  }),
  Object.freeze({
    filename: "20260912180100_sending_inbox_identity_concurrency.sql",
    name: "sending_inbox_identity_concurrency",
    statements: Object.freeze(["select 150"]),
    version: "20260912180100",
  }),
  Object.freeze({
    filename:
      "20260912200000_strategy_proposal_compact_prompts_and_invocation_policy.sql",
    name: "strategy_proposal_compact_prompts_and_invocation_policy",
    statements: Object.freeze(["select 151"]),
    version: "20260912200000",
  }),
  Object.freeze({
    filename:
      "20260913120000_employer_facts_recovery_and_signal_settlement.sql",
    name: "employer_facts_recovery_and_signal_settlement",
    statements: Object.freeze(["select 152"]),
    version: "20260913120000",
  }),
  Object.freeze({
    filename: "20260913140000_candidate_scoring_failure_sub_codes.sql",
    name: "candidate_scoring_failure_sub_codes",
    statements: Object.freeze(["select 153"]),
    version: "20260913140000",
  }),
  Object.freeze({
    filename: "20260913140100_candidate_evidence_classifier_v4.sql",
    name: "candidate_evidence_classifier_v4",
    statements: Object.freeze(["select 154"]),
    version: "20260913140100",
  }),
  Object.freeze({
    filename: "20260913150000_sourcing_cohort_person_pool_allocation.sql",
    name: "sourcing_cohort_person_pool_allocation",
    statements: Object.freeze(["select 155"]),
    version: "20260913150000",
  }),
  Object.freeze({
    filename: "20260913150100_strategy_generation_refusal_causes.sql",
    name: "strategy_generation_refusal_causes",
    statements: Object.freeze(["select 156"]),
    version: "20260913150100",
  }),
  Object.freeze({
    filename: "20260913150200_seed_strategy_generation_v14_prompts.sql",
    name: "seed_strategy_generation_v14_prompts",
    statements: Object.freeze(["select 157"]),
    version: "20260913150200",
  }),
  Object.freeze({
    filename:
      "20260913160000_strategy_confirmation_provenance_ignores_ordinal.sql",
    name: "strategy_confirmation_provenance_ignores_ordinal",
    statements: Object.freeze(["select 158"]),
    version: "20260913160000",
  }),
  Object.freeze({
    filename: "20260913160100_sending_release_capability_authority.sql",
    name: "sending_release_capability_authority",
    statements: Object.freeze(["select 159"]),
    version: "20260913160100",
  }),
  Object.freeze({
    filename: "20260913161000_sending_release_effect_admission.sql",
    name: "sending_release_effect_admission",
    statements: Object.freeze(["select 160"]),
    version: "20260913161000",
  }),
  Object.freeze({
    filename: "20260913170000_release_not_dispatched_successors.sql",
    name: "release_not_dispatched_successors",
    statements: Object.freeze(["select 161"]),
    version: "20260913170000",
  }),
  Object.freeze({
    filename: "20260913180000_sourcing_run_route_policy_v2.sql",
    name: "sourcing_run_route_policy_v2",
    statements: Object.freeze(["select 162"]),
    version: "20260913180000",
  }),
  Object.freeze({
    filename: "20260913180100_strategy_generation_ai_run_cost.sql",
    name: "strategy_generation_ai_run_cost",
    statements: Object.freeze(["select 163"]),
    version: "20260913180100",
  }),
  Object.freeze({
    filename: "20260913180200_seed_strategy_generation_v15_prompts.sql",
    name: "seed_strategy_generation_v15_prompts",
    statements: Object.freeze(["select 164"]),
    version: "20260913180200",
  }),
  Object.freeze({
    filename: "20260913190000_candidate_scoring_rerun_fixes.sql",
    name: "candidate_scoring_rerun_fixes",
    statements: Object.freeze(["select 165"]),
    version: "20260913190000",
  }),
  Object.freeze({
    filename: "20260913190100_sourcing_results_stage_coverage.sql",
    name: "sourcing_results_stage_coverage",
    statements: Object.freeze(["select 166"]),
    version: "20260913190100",
  }),
  Object.freeze({
    filename: "20260913200000_strategy_input_invalid_failure_cause.sql",
    name: "strategy_input_invalid_failure_cause",
    statements: Object.freeze(["select 167"]),
    version: "20260913200000",
  }),
  Object.freeze({
    filename: "20260914010000_stage_2_scoring_reservation.sql",
    name: "stage_2_scoring_reservation",
    statements: Object.freeze(["select 168"]),
    version: "20260914010000",
  }),
  Object.freeze({
    filename: "20260914020000_recover_serialized_launch_after_warmup_drift.sql",
    name: "recover_serialized_launch_after_warmup_drift",
    statements: Object.freeze(["select 169"]),
    version: "20260914020000",
  }),
  Object.freeze({
    filename: "20260914030000_preserve_reply_stops_across_resume.sql",
    name: "preserve_reply_stops_across_resume",
    statements: Object.freeze(["select 170"]),
    version: "20260914030000",
  }),
  Object.freeze({
    filename: "20260914040000_complete_sequences_from_confirmed_sends.sql",
    name: "complete_sequences_from_confirmed_sends",
    statements: Object.freeze(["select 171"]),
    version: "20260914040000",
  }),
  Object.freeze({
    filename: "20260914045000_recover_exact_step_bounce_before_send.sql",
    name: "recover_exact_step_bounce_before_send",
    statements: Object.freeze(["select 172"]),
    version: "20260914045000",
  }),
  Object.freeze({
    filename: "20260914050000_recover_missing_send_observations.sql",
    name: "recover_missing_send_observations",
    statements: Object.freeze(["select 173"]),
    version: "20260914050000",
  }),
  Object.freeze({
    filename: "20260914060000_project_late_member_replies.sql",
    name: "project_late_member_replies",
    statements: Object.freeze(["select 174"]),
    version: "20260914060000",
  }),
  Object.freeze({
    filename: "20260915010000_sending_resume_safety_pause.sql",
    name: "sending_resume_safety_pause",
    statements: Object.freeze(["select 175"]),
    version: "20260915010000",
  }),
  Object.freeze({
    filename: "20260915020000_reconcile_superseded_day_controls.sql",
    name: "reconcile_superseded_day_controls",
    statements: Object.freeze(["select 176"]),
    version: "20260915020000",
  }),
  Object.freeze({
    filename: "20260915030000_bind_sending_day_release_authority.sql",
    name: "bind_sending_day_release_authority",
    statements: Object.freeze(["select 177"]),
    version: "20260915030000",
  }),
  Object.freeze({
    filename: "20260915040000_recover_pending_sending_commands.sql",
    name: "recover_pending_sending_commands",
    statements: Object.freeze(["select 178"]),
    version: "20260915040000",
  }),
  Object.freeze({
    filename: "20260915050000_replan_remaining_sequence_steps.sql",
    name: "replan_remaining_sequence_steps",
    statements: Object.freeze(["select 179"]),
    version: "20260915050000",
  }),
  Object.freeze({
    filename: "20260915060000_attribute_resumed_sequence_sends.sql",
    name: "attribute_resumed_sequence_sends",
    statements: Object.freeze(["select 180"]),
    version: "20260915060000",
  }),
  Object.freeze({
    filename: "20260915070000_company_identity_primary_domain.sql",
    name: "company_identity_primary_domain",
    statements: Object.freeze(["select 181"]),
    version: "20260915070000",
  }),
  Object.freeze({
    filename: "20260915070001_project_current_sequence_plan_progress.sql",
    name: "project_current_sequence_plan_progress",
    statements: Object.freeze(["select 182"]),
    version: "20260915070001",
  }),
  Object.freeze({
    filename: "20260915080000_confirm_resumed_sending_day_projection.sql",
    name: "confirm_resumed_sending_day_projection",
    statements: Object.freeze(["select 183"]),
    version: "20260915080000",
  }),
  Object.freeze({
    filename: "20260915090000_restore_sequence_plan_history.sql",
    name: "restore_sequence_plan_history",
    statements: Object.freeze(["select 184"]),
    version: "20260915090000",
  }),
  Object.freeze({
    filename: "20260916082924_paginate_sourcing_results_before_detail.sql",
    name: "paginate_sourcing_results_before_detail",
    statements: Object.freeze(["select 185"]),
    version: "20260916082924",
  }),
  Object.freeze({
    filename: "20260916140000_enforce_sending_history_email_budget.sql",
    name: "enforce_sending_history_email_budget",
    statements: Object.freeze(["select 186"]),
    version: "20260916140000",
  }),
  Object.freeze({
    filename: "20260917000000_extract_reply_stop_cascade.sql",
    name: "extract_reply_stop_cascade",
    statements: Object.freeze(["select 187"]),
    version: "20260917000000",
  }),
  Object.freeze({
    filename: "20260917010000_triage_intake_and_inbox.sql",
    name: "triage_intake_and_inbox",
    statements: Object.freeze(["select 188"]),
    version: "20260917010000",
  }),
  Object.freeze({
    filename: "20260917042941_remove_strategy_and_sourcing_lanes.sql",
    name: "remove_strategy_and_sourcing_lanes",
    statements: Object.freeze(["select 189"]),
    version: "20260917042941",
  }),
  Object.freeze({
    filename: "20260917043000_count_unmatched_replies_by_receiving_mailbox.sql",
    name: "count_unmatched_replies_by_receiving_mailbox",
    statements: Object.freeze(["select 190"]),
    version: "20260917043000",
  }),
  Object.freeze({
    filename: "20260917044000_attach_late_reply_content.sql",
    name: "attach_late_reply_content",
    statements: Object.freeze(["select 191"]),
    version: "20260917044000",
  }),
  Object.freeze({
    filename: "20260917050000_triage_decisions_and_submission.sql",
    name: "triage_decisions_and_submission",
    statements: Object.freeze(["select 192"]),
    version: "20260917050000",
  }),
  Object.freeze({
    filename: "20260917060000_activate_triage_reply_classification_prompt.sql",
    name: "activate_triage_reply_classification_prompt",
    statements: Object.freeze(["select 193"]),
    version: "20260917060000",
  }),
  Object.freeze({
    filename: "20260917070000_triage_reply_send.sql",
    name: "triage_reply_send",
    statements: Object.freeze(["select 194"]),
    version: "20260917070000",
  }),
  Object.freeze({
    filename: "20260917080000_project_triage_outcome_on_members.sql",
    name: "project_triage_outcome_on_members",
    statements: Object.freeze(["select 195"]),
    version: "20260917080000",
  }),
  Object.freeze({
    filename: "20260917090000_activate_triage_submission_note_prompt.sql",
    name: "activate_triage_submission_note_prompt",
    statements: Object.freeze(["select 196"]),
    version: "20260917090000",
  }),
  Object.freeze({
    filename: "20260917100000_show_the_reply_sender_address.sql",
    name: "show_the_reply_sender_address",
    statements: Object.freeze(["select 197"]),
    version: "20260917100000",
  }),
  Object.freeze({
    filename: "20260917213106_sourcing_workspace_and_strategy_edit.sql",
    name: "sourcing_workspace_and_strategy_edit",
    statements: Object.freeze(["select 198"]),
    version: "20260917213106",
  }),
  Object.freeze({
    filename: "20260918000000_sourcing_chat_turns.sql",
    name: "sourcing_chat_turns",
    statements: Object.freeze(["select 199"]),
    version: "20260918000000",
  }),
  Object.freeze({
    filename: "20260918010000_sourcing_chat_agent.sql",
    name: "sourcing_chat_agent",
    statements: Object.freeze(["select 200"]),
    version: "20260918010000",
  }),
  Object.freeze({
    filename: "20260918120000_harden_triage_before_staging.sql",
    name: "harden_triage_before_staging",
    statements: Object.freeze(["select 201"]),
    version: "20260918120000",
  }),
  Object.freeze({
    filename: "20260918134549_sourcing_strategy_approval.sql",
    name: "sourcing_strategy_approval",
    statements: Object.freeze(["select 202"]),
    version: "20260918134549",
  }),
  Object.freeze({
    filename: "20260918140000_confirm_readback_in_dispatch_millisecond.sql",
    name: "confirm_readback_in_dispatch_millisecond",
    statements: Object.freeze(["select 203"]),
    version: "20260918140000",
  }),
  Object.freeze({
    filename: "20260918150000_sending_unobserved_generation_evidence.sql",
    name: "sending_unobserved_generation_evidence",
    statements: Object.freeze(["select 204"]),
    version: "20260918150000",
  }),
  Object.freeze({
    filename: "20260918160000_shared_triage_history_budget.sql",
    name: "shared_triage_history_budget",
    statements: Object.freeze(["select 205"]),
    version: "20260918160000",
  }),
  Object.freeze({
    filename: "20260918180000_bound_shared_history_admission.sql",
    name: "bound_shared_history_admission",
    statements: Object.freeze(["select 206"]),
    version: "20260918180000",
  }),
  Object.freeze({
    filename: "20260918190000_triage_reply_send_recovery_reach.sql",
    name: "triage_reply_send_recovery_reach",
    statements: Object.freeze(["select 207"]),
    version: "20260918190000",
  }),
  Object.freeze({
    filename: "20260918222914_sourcing_run_execution.sql",
    name: "sourcing_run_execution",
    statements: Object.freeze(["select 208"]),
    version: "20260918222914",
  }),
  Object.freeze({
    filename: "20260919120000_sourcing_signal_ranking.sql",
    name: "sourcing_signal_ranking",
    statements: Object.freeze(["select 209"]),
    version: "20260919120000",
  }),
  Object.freeze({
    filename: "20260919130000_sourcing_chat_resolve_tool.sql",
    name: "sourcing_chat_resolve_tool",
    statements: Object.freeze(["select 210"]),
    version: "20260919130000",
  }),
  Object.freeze({
    filename: "20260919150000_resolve_stale_ambiguous_triage_reply_send.sql",
    name: "resolve_stale_ambiguous_triage_reply_send",
    statements: Object.freeze(["select 211"]),
    version: "20260919150000",
  }),
  Object.freeze({
    filename: "20260920010000_scoped_sending_acceptance.sql",
    name: "scoped_sending_acceptance",
    statements: Object.freeze(["select 212"]),
    version: "20260920010000",
  }),
  Object.freeze({
    filename: "20260920110000_sourcing_chat_preview_people_tool.sql",
    name: "sourcing_chat_preview_people_tool",
    statements: Object.freeze(["select 213"]),
    version: "20260920110000",
  }),
  Object.freeze({
    filename: "20260920120000_sourcing_chat_explore_values_tool.sql",
    name: "sourcing_chat_explore_values_tool",
    statements: Object.freeze(["select 214"]),
    version: "20260920120000",
  }),
  Object.freeze({
    filename: "20260920130000_sourcing_chat_find_companies_tool.sql",
    name: "sourcing_chat_find_companies_tool",
    statements: Object.freeze(["select 215"]),
    version: "20260920130000",
  }),
  Object.freeze({
    filename: "20260920140000_sourcing_chat_web_search_tool.sql",
    name: "sourcing_chat_web_search_tool",
    statements: Object.freeze(["select 216"]),
    version: "20260920140000",
  }),
  Object.freeze({
    filename: "20260920150000_sourcing_profile_judgement.sql",
    name: "sourcing_profile_judgement",
    statements: Object.freeze(["select 217"]),
    version: "20260920150000",
  }),
  Object.freeze({
    filename: "20260921010000_adopt_existing_scoped_sending_campaign.sql",
    name: "adopt_existing_scoped_sending_campaign",
    statements: Object.freeze(["select 218"]),
    version: "20260921010000",
  }),
  Object.freeze({
    filename: "20260921020000_scope_adoption_workspace_effect_checks.sql",
    name: "scope_adoption_workspace_effect_checks",
    statements: Object.freeze(["select 219"]),
    version: "20260921020000",
  }),
  Object.freeze({
    filename: "20260921030000_amend_scoped_sending_calendar.sql",
    name: "amend_scoped_sending_calendar",
    statements: Object.freeze(["select 220"]),
    version: "20260921030000",
  }),
  Object.freeze({
    filename: "20260921040000_fix_scoped_sending_work_discovery.sql",
    name: "fix_scoped_sending_work_discovery",
    statements: Object.freeze(["select 221"]),
    version: "20260921040000",
  }),
  Object.freeze({
    filename: "20260921050000_bound_scoped_sending_day_planning.sql",
    name: "bound_scoped_sending_day_planning",
    statements: Object.freeze(["select 222"]),
    version: "20260921050000",
  }),
  Object.freeze({
    filename: "20260921060000_normalize_current_completed_sending_campaign.sql",
    name: "normalize_current_completed_sending_campaign",
    statements: Object.freeze(["select 223"]),
    version: "20260921060000",
  }),
  Object.freeze({
    filename: "20260921070000_retire_redundant_undispatched_day_activation.sql",
    name: "retire_redundant_undispatched_day_activation",
    statements: Object.freeze(["select 224"]),
    version: "20260921070000",
  }),
  Object.freeze({
    filename: "20260921080000_preserve_no_dispatch_activation_history.sql",
    name: "preserve_no_dispatch_activation_history",
    statements: Object.freeze(["select 225"]),
    version: "20260921080000",
  }),
  Object.freeze({
    filename: "20260921090000_campaign_copy_sender_safe_prompt.sql",
    name: "campaign_copy_sender_safe_prompt",
    statements: Object.freeze(["select 226"]),
    version: "20260921090000",
  }),
  Object.freeze({
    filename: "20260921095000_hide_pending_triage_classification.sql",
    name: "hide_pending_triage_classification",
    statements: Object.freeze(["select 227"]),
    version: "20260921095000",
  }),
  Object.freeze({
    filename: "20260921100000_verify_sending_mailbox_identity.sql",
    name: "verify_sending_mailbox_identity",
    statements: Object.freeze(["select 228"]),
    version: "20260921100000",
  }),
  Object.freeze({
    filename: "20260921110000_exclude_triage_replies_from_sequence_history.sql",
    name: "exclude_triage_replies_from_sequence_history",
    statements: Object.freeze(["select 229"]),
    version: "20260921110000",
  }),
  Object.freeze({
    filename: "20260921120000_correct_triage_reply_sequence_history.sql",
    name: "correct_triage_reply_sequence_history",
    statements: Object.freeze(["select 230"]),
    version: "20260921120000",
  }),
  Object.freeze({
    filename: "20260921130000_continue_scoped_sending_after_human_pause.sql",
    name: "continue_scoped_sending_after_human_pause",
    statements: Object.freeze(["select 231"]),
    version: "20260921130000",
  }),
  Object.freeze({
    filename: "20260921140000_filter_unusable_message_draft_sources.sql",
    name: "filter_unusable_message_draft_sources",
    statements: Object.freeze(["select 232"]),
    version: "20260921140000",
  }),
  Object.freeze({
    filename: "20260921150000_recover_unpublished_reply_classification.sql",
    name: "recover_unpublished_reply_classification",
    statements: Object.freeze(["select 233"]),
    version: "20260921150000",
  }),
  Object.freeze({
    filename: "20260921160000_recover_launch_after_sender_identity_drift.sql",
    name: "recover_launch_after_sender_identity_drift",
    statements: Object.freeze(["select 234"]),
    version: "20260921160000",
  }),
  Object.freeze({
    filename: "20260921164625_candidate_profile_review_reads.sql",
    name: "candidate_profile_review_reads",
    statements: Object.freeze(["select 235"]),
    version: "20260921164625",
  }),
  Object.freeze({
    filename: "20260921200113_approve_reviewed_candidate.sql",
    name: "approve_reviewed_candidate",
    statements: Object.freeze(["select 236"]),
    version: "20260921200113",
  }),
  Object.freeze({
    filename: "20260921221332_reject_reviewed_candidate.sql",
    name: "reject_reviewed_candidate",
    statements: Object.freeze(["select 237"]),
    version: "20260921221332",
  }),
  Object.freeze({
    filename: "20260922004517_skip_and_resume_candidate_review.sql",
    name: "skip_and_resume_candidate_review",
    statements: Object.freeze(["select 238"]),
    version: "20260922004517",
  }),
  Object.freeze({
    filename: "20260923010000_slack_channels_and_delivery.sql",
    name: "slack_channels_and_delivery",
    statements: Object.freeze(["select 239"]),
    version: "20260923010000",
  }),
  Object.freeze({
    filename: "20260923010001_project_member_reply_classification.sql",
    name: "project_member_reply_classification",
    statements: Object.freeze(["select 240"]),
    version: "20260923010001",
  }),
  Object.freeze({
    filename: "20260923020000_reuse_contacts_before_provider_discovery.sql",
    name: "reuse_contacts_before_provider_discovery",
    statements: Object.freeze(["select 241"]),
    version: "20260923020000",
  }),
  Object.freeze({
    filename: "20260923030000_amend_scoped_sending_fourth_recipient.sql",
    name: "amend_scoped_sending_fourth_recipient",
    statements: Object.freeze(["select 242"]),
    version: "20260923030000",
  }),
  Object.freeze({
    filename: "20260923040000_preserve_unstarted_enrichment_details.sql",
    name: "preserve_unstarted_enrichment_details",
    statements: Object.freeze(["select 243"]),
    version: "20260923040000",
  }),
  Object.freeze({
    filename: "20260923041845_activate_role_for_sourcing.sql",
    name: "activate_role_for_sourcing",
    statements: Object.freeze(["select 244"]),
    version: "20260923041845",
  }),
  Object.freeze({
    filename: "20260923050000_amend_scoped_sending_daily_allowance.sql",
    name: "amend_scoped_sending_daily_allowance",
    statements: Object.freeze(["select 245"]),
    version: "20260923050000",
  }),
  Object.freeze({
    filename: "20260923060000_reuse_identical_acknowledged_release_copy.sql",
    name: "reuse_identical_acknowledged_release_copy",
    statements: Object.freeze(["select 246"]),
    version: "20260923060000",
  }),
  Object.freeze({
    filename: "20260923070000_require_latest_acknowledged_release_copy.sql",
    name: "require_latest_acknowledged_release_copy",
    statements: Object.freeze(["select 247"]),
    version: "20260923070000",
  }),
  Object.freeze({
    filename: "20260923073824_complete_sourcing_profile_scoring.sql",
    name: "complete_sourcing_profile_scoring",
    statements: Object.freeze(["select 248"]),
    version: "20260923073824",
  }),
  Object.freeze({
    filename: "20260923120000_slack_submission_delivery_runtime.sql",
    name: "slack_submission_delivery_runtime",
    statements: Object.freeze(["select 249"]),
    version: "20260923120000",
  }),
  Object.freeze({
    filename: "20260923140000_slack_decisions_and_threads.sql",
    name: "slack_decisions_and_threads",
    statements: Object.freeze(["select 250"]),
    version: "20260923140000",
  }),
  Object.freeze({
    filename: "20260923200000_extend_sending_window.sql",
    name: "extend_sending_window",
    statements: Object.freeze(["select 251"]),
    version: "20260923200000",
  }),
  Object.freeze({
    filename: "20260924050000_paginate_filter_sourcing_results.sql",
    name: "paginate_filter_sourcing_results",
    statements: Object.freeze(["select 252"]),
    version: "20260924050000",
  }),
  Object.freeze({
    filename: "20260924060000_review_role_time_zone_at_activation.sql",
    name: "review_role_time_zone_at_activation",
    statements: Object.freeze(["select 253"]),
    version: "20260924060000",
  }),
  Object.freeze({
    filename: "20260925033256_sourcing_chat_failure_detail.sql",
    name: "sourcing_chat_failure_detail",
    statements: Object.freeze(["select 254"]),
    version: "20260925033256",
  }),
  Object.freeze({
    filename: "20260925120000_sourcing_checklist_bands.sql",
    name: "sourcing_checklist_bands",
    statements: Object.freeze(["select 255"]),
    version: "20260925120000",
  }),
  Object.freeze({
    filename: "20260926120000_sourcing_scan_pages.sql",
    name: "sourcing_scan_pages",
    statements: Object.freeze(["select 256"]),
    version: "20260926120000",
  }),
  Object.freeze({
    filename: "20260927120000_company_facts.sql",
    name: "company_facts",
    statements: Object.freeze(["select 257"]),
    version: "20260927120000",
  }),
  Object.freeze({
    filename: "20260927130000_sourcing_chat_prompt_v10.sql",
    name: "sourcing_chat_prompt_v10",
    statements: Object.freeze(["select 258"]),
    version: "20260927130000",
  }),
  Object.freeze({
    filename: "20260927140000_sourcing_scan_company_credit_visibility.sql",
    name: "sourcing_scan_company_credit_visibility",
    statements: Object.freeze(["select 259"]),
    version: "20260927140000",
  }),
  Object.freeze({
    filename: "20260928000000_sourcing_chat_questions_estimate.sql",
    name: "sourcing_chat_questions_estimate",
    statements: Object.freeze(["select 260"]),
    version: "20260928000000",
  }),
  Object.freeze({
    filename: "20260928010000_sourcing_chat_prompt_v11.sql",
    name: "sourcing_chat_prompt_v11",
    statements: Object.freeze(["select 261"]),
    version: "20260928010000",
  }),
  Object.freeze({
    filename: "20260929000000_sourcing_run_lineage.sql",
    name: "sourcing_run_lineage",
    statements: Object.freeze(["select 262"]),
    version: "20260929000000",
  }),
  Object.freeze({
    filename: "20260930000000_sourcing_judgement_requirements.sql",
    name: "sourcing_judgement_requirements",
    statements: Object.freeze(["select 263"]),
    version: "20260930000000",
  }),
  Object.freeze({
    filename: "20260930010000_sourcing_profile_judgement_prompt_v2.sql",
    name: "sourcing_profile_judgement_prompt_v2",
    statements: Object.freeze(["select 264"]),
    version: "20260930010000",
  }),
  Object.freeze({
    filename: "20260930020000_sourcing_chat_prompt_v12.sql",
    name: "sourcing_chat_prompt_v12",
    statements: Object.freeze(["select 265"]),
    version: "20260930020000",
  }),
  Object.freeze({
    filename: "20261001000000_sourcing_scan_company_budget.sql",
    name: "sourcing_scan_company_budget",
    statements: Object.freeze(["select 266"]),
    version: "20261001000000",
  }),
  Object.freeze({
    filename: "20261001010000_sourcing_chat_prompt_v13.sql",
    name: "sourcing_chat_prompt_v13",
    statements: Object.freeze(["select 267"]),
    version: "20261001010000",
  }),
  Object.freeze({
    filename: "20261001020000_sourcing_chat_prompt_v14.sql",
    name: "sourcing_chat_prompt_v14",
    statements: Object.freeze(["select 268"]),
    version: "20261001020000",
  }),
  Object.freeze({
    filename: "20261001030000_crust_contact_unknown_rate_summary.sql",
    name: "crust_contact_unknown_rate_summary",
    statements: Object.freeze(["select 269"]),
    version: "20261001030000",
  }),
  Object.freeze({
    filename: "20261002020000_slack_intro_send.sql",
    name: "slack_intro_send",
    statements: Object.freeze(["select 270"]),
    version: "20261002020000",
  }),
  Object.freeze({
    filename: "20261002030000_reconcile_slack_intro_runtime_floor.sql",
    name: "reconcile_slack_intro_runtime_floor",
    statements: Object.freeze(["select 271"]),
    version: "20261002030000",
  }),
  Object.freeze({
    filename: "20261002040000_block_resubmission_after_intro.sql",
    name: "block_resubmission_after_intro",
    statements: Object.freeze(["select 272"]),
    version: "20261002040000",
  }),
  Object.freeze({
    filename: "20261002050000_fence_intro_during_role_archive.sql",
    name: "fence_intro_during_role_archive",
    statements: Object.freeze(["select 273"]),
    version: "20261002050000",
  }),
  Object.freeze({
    filename: "20261002060000_project_sourced_triage_profile_context.sql",
    name: "project_sourced_triage_profile_context",
    statements: Object.freeze(["select 274"]),
    version: "20261002060000",
  }),
  Object.freeze({
    filename: "20261002070000_hide_triage_actions_for_inactive_owner.sql",
    name: "hide_triage_actions_for_inactive_owner",
    statements: Object.freeze(["select 275"]),
    version: "20261002070000",
  }),
  Object.freeze({
    filename: "20261002080000_update_role_scheduling_url.sql",
    name: "update_role_scheduling_url",
    statements: Object.freeze(["select 276"]),
    version: "20261002080000",
  }),
  Object.freeze({
    filename: "20261002090000_count_effective_weekly_approvals.sql",
    name: "count_effective_weekly_approvals",
    statements: Object.freeze(["select 277"]),
    version: "20261002090000",
  }),
  Object.freeze({
    filename: "20261003000000_sourcing_checklist_evidence_v4.sql",
    name: "sourcing_checklist_evidence_v4",
    statements: Object.freeze(["select 278"]),
    version: "20261003000000",
  }),
  Object.freeze({
    filename: "20261003010000_sourcing_chat_prompt_v15.sql",
    name: "sourcing_chat_prompt_v15",
    statements: Object.freeze(["select 279"]),
    version: "20261003010000",
  }),
  Object.freeze({
    filename: "20261004000000_company_facts_stage_size.sql",
    name: "company_facts_stage_size",
    statements: Object.freeze(["select 280"]),
    version: "20261004000000",
  }),
  Object.freeze({
    filename: "20261004050000_sourcing_chat_prompt_v16.sql",
    name: "sourcing_chat_prompt_v16",
    statements: Object.freeze(["select 281"]),
    version: "20261004050000",
  }),
  Object.freeze({
    filename: "20261005000000_sourcing_scan_page_cap.sql",
    name: "sourcing_scan_page_cap",
    statements: Object.freeze(["select 282"]),
    version: "20261005000000",
  }),
  Object.freeze({
    filename: "20261005010000_sourcing_checklist_evidence_v5.sql",
    name: "sourcing_checklist_evidence_v5",
    statements: Object.freeze(["select 283"]),
    version: "20261005010000",
  }),
  Object.freeze({
    filename: "20261005020000_sourcing_chat_prompt_v17.sql",
    name: "sourcing_chat_prompt_v17",
    statements: Object.freeze(["select 284"]),
    version: "20261005020000",
  }),
  Object.freeze({
    filename: "20261005030000_sourcing_chat_prompt_v18.sql",
    name: "sourcing_chat_prompt_v18",
    statements: Object.freeze(["select 285"]),
    version: "20261005030000",
  }),
  Object.freeze({
    filename: "20261006000000_sourcing_scan_page_cap_40.sql",
    name: "sourcing_scan_page_cap_40",
    statements: Object.freeze(["select 286"]),
    version: "20261006000000",
  }),
  Object.freeze({
    filename: "20261007000000_sourcing_chat_prompt_v19.sql",
    name: "sourcing_chat_prompt_v19",
    statements: Object.freeze(["select 287"]),
    version: "20261007000000",
  }),
  Object.freeze({
    filename: "20261008000000_sourcing_chat_threads.sql",
    name: "sourcing_chat_threads",
    statements: Object.freeze(["select 288"]),
    version: "20261008000000",
  }),
  Object.freeze({
    filename: "20261008010000_sourcing_results_also_in.sql",
    name: "sourcing_results_also_in",
    statements: Object.freeze(["select 289"]),
    version: "20261008010000",
  }),
  Object.freeze({
    filename: "20261009000000_sourcing_review_facets.sql",
    name: "sourcing_review_facets",
    statements: Object.freeze(["select 290"]),
    version: "20261009000000",
  }),
  Object.freeze({
    filename: "20261010000000_retire_candidate_review_skip.sql",
    name: "retire_candidate_review_skip",
    statements: Object.freeze(["select 291"]),
    version: "20261010000000",
  }),
  Object.freeze({
    filename: "20261012063651_start_mailbox_sending_at_daily_cap.sql",
    name: "start_mailbox_sending_at_daily_cap",
    statements: Object.freeze(["select 292"]),
    version: "20261012063651",
  }),
  Object.freeze({
    filename: "20261012150000_sourcing_judgement_versions.sql",
    name: "sourcing_judgement_versions",
    statements: Object.freeze(["select 293"]),
    version: "20261012150000",
  }),
  Object.freeze({
    filename: "20261012150100_review_decision_context.sql",
    name: "review_decision_context",
    statements: Object.freeze(["select 294"]),
    version: "20261012150100",
  }),
  Object.freeze({
    filename: "20261012150200_candidate_decision_lineage.sql",
    name: "candidate_decision_lineage",
    statements: Object.freeze(["select 295"]),
    version: "20261012150200",
  }),
  Object.freeze({
    filename: "20261012150300_record_candidate_stage.sql",
    name: "record_candidate_stage",
    statements: Object.freeze(["select 296"]),
    version: "20261012150300",
  }),
  Object.freeze({
    filename: "20261012150400_candidate_approval_reasons.sql",
    name: "candidate_approval_reasons",
    statements: Object.freeze(["select 297"]),
    version: "20261012150400",
  }),
  Object.freeze({
    filename: "20261012150500_criterion_verdict_corrections.sql",
    name: "criterion_verdict_corrections",
    statements: Object.freeze(["select 298"]),
    version: "20261012150500",
  }),
  Object.freeze({
    filename: "20261012150600_company_data_use_policies.sql",
    name: "company_data_use_policies",
    statements: Object.freeze(["select 299"]),
    version: "20261012150600",
  }),
  Object.freeze({
    filename: "20261012150700_sourcing_label_samples.sql",
    name: "sourcing_label_samples",
    statements: Object.freeze(["select 300"]),
    version: "20261012150700",
  }),
  Object.freeze({
    filename: "20261012150800_protected_attribute_rule_usage.sql",
    name: "protected_attribute_rule_usage",
    statements: Object.freeze(["select 301"]),
    version: "20261012150800",
  }),
  Object.freeze({
    filename: "20261012150900_record_terminal_candidate_outcomes.sql",
    name: "record_terminal_candidate_outcomes",
    statements: Object.freeze(["select 302"]),
    version: "20261012150900",
  }),
  Object.freeze({
    filename: "20261012151000_sourcing_sample_labels.sql",
    name: "sourcing_sample_labels",
    statements: Object.freeze(["select 303"]),
    version: "20261012151000",
  }),
  Object.freeze({
    filename: "20261012204026_scope_triage_submission_link_normalization.sql",
    name: "scope_triage_submission_link_normalization",
    statements: Object.freeze(["select 304"]),
    version: "20261012204026",
  }),
  Object.freeze({
    filename: "20261012204221_ground_client_notes_in_full_profile_and_role.sql",
    name: "ground_client_notes_in_full_profile_and_role",
    statements: Object.freeze(["select 305"]),
    version: "20261012204221",
  }),
  Object.freeze({
    filename: "20261012220000_training_dataset_reader.sql",
    name: "training_dataset_reader",
    statements: Object.freeze(["select 306"]),
    version: "20261012220000",
  }),
  Object.freeze({
    filename: "20261012231252_widen_decision_context_view_modes.sql",
    name: "widen_decision_context_view_modes",
    statements: Object.freeze(["select 307"]),
    version: "20261012231252",
  }),
  Object.freeze({
    filename: "20261013070000_revoke_pre_opt_in_company_creation.sql",
    name: "revoke_pre_opt_in_company_creation",
    statements: Object.freeze(["select 308"]),
    version: "20261013070000",
  }),
  Object.freeze({
    filename: "20261013071000_drop_reasonless_approve_wrappers.sql",
    name: "drop_reasonless_approve_wrappers",
    statements: Object.freeze(["select 309"]),
    version: "20261013071000",
  }),
  Object.freeze({
    filename: "20261013194934_sourcing_chat_prompt_v20.sql",
    name: "sourcing_chat_prompt_v20",
    statements: Object.freeze(["select 310"]),
    version: "20261013194934",
  }),
  Object.freeze({
    filename: "20261013221711_sourcing_judgement_fail_closed.sql",
    name: "sourcing_judgement_fail_closed",
    statements: Object.freeze(["select 311"]),
    version: "20261013221711",
  }),
  Object.freeze({
    filename: "20261013221715_sourcing_chat_prompt_v21.sql",
    name: "sourcing_chat_prompt_v21",
    statements: Object.freeze(["select 312"]),
    version: "20261013221715",
  }),
  Object.freeze({
    filename: "20261014175208_role_intake_company_suppression_csv.sql",
    name: "role_intake_company_suppression_csv",
    statements: Object.freeze(["select 313"]),
    version: "20261014175208",
  }),
  Object.freeze({
    filename: "20261014222656_format_slack_submissions_and_client_notes.sql",
    name: "format_slack_submissions_and_client_notes",
    statements: Object.freeze(["select 314"]),
    version: "20261014222656",
  }),
  Object.freeze({
    filename: "20261015033448_sourcing_read_path_indexes.sql",
    name: "sourcing_read_path_indexes",
    statements: Object.freeze(["select 315"]),
    version: "20261015033448",
  }),
  Object.freeze({
    filename: "20261015034200_bound_unfinished_review_runs_read.sql",
    name: "bound_unfinished_review_runs_read",
    statements: Object.freeze(["select 316"]),
    version: "20261015034200",
  }),
  Object.freeze({
    filename: "20261015034938_sourcing_results_page_scale.sql",
    name: "sourcing_results_page_scale",
    statements: Object.freeze(["select 317"]),
    version: "20261015034938",
  }),
  Object.freeze({
    filename: "20261015035609_sourcing_status_read.sql",
    name: "sourcing_status_read",
    statements: Object.freeze(["select 318"]),
    version: "20261015035609",
  }),
  Object.freeze({
    filename: "20261015231424_company_logos.sql",
    name: "company_logos",
    statements: Object.freeze(["select 319"]),
    version: "20261015231424",
  }),
  Object.freeze({
    filename: "20261016054857_share_company_sending_domains.sql",
    name: "share_company_sending_domains",
    statements: Object.freeze(["select 320"]),
    version: "20261016054857",
  }),
  Object.freeze({
    filename: "20261017021311_archive_role.sql",
    name: "archive_role",
    statements: Object.freeze(["select 321"]),
    version: "20261017021311",
  }),
  Object.freeze({
    filename: "20261019032012_sourcing_chat_prompt_v22.sql",
    name: "sourcing_chat_prompt_v22",
    statements: Object.freeze(["select 322"]),
    version: "20261019032012",
  }),
  Object.freeze({
    filename: "20261019035514_sourcing_chat_prompt_v23.sql",
    name: "sourcing_chat_prompt_v23",
    statements: Object.freeze(["select 323"]),
    version: "20261019035514",
  }),
  Object.freeze({
    filename: "20261019064524_sourcing_scan_resumes_after_judgement.sql",
    name: "sourcing_scan_resumes_after_judgement",
    statements: Object.freeze(["select 324"]),
    version: "20261019064524",
  }),
  Object.freeze({
    filename: "20261019162524_populate_candidate_names.sql",
    name: "populate_candidate_names",
    statements: Object.freeze(["select 325"]),
    version: "20261019162524",
  }),
  Object.freeze({
    filename: "20261019172537_expose_sending_approval_readiness.sql",
    name: "expose_sending_approval_readiness",
    statements: Object.freeze(["select 326"]),
    version: "20261019172537",
  }),
  Object.freeze({
    filename: "20261020042521_support_non_expiring_sending_approval.sql",
    name: "support_non_expiring_sending_approval",
    statements: Object.freeze(["select 327"]),
    version: "20261020042521",
  }),
  Object.freeze({
    filename: "20261020142140_activate_triage_reply_draft_prompt.sql",
    name: "activate_triage_reply_draft_prompt",
    statements: Object.freeze(["select 328"]),
    version: "20261020142140",
  }),
  Object.freeze({
    filename: "20261020145703_linkedin_profile_imports.sql",
    name: "linkedin_profile_imports",
    statements: Object.freeze(["select 329"]),
    version: "20261020145703",
  }),
  Object.freeze({
    filename: "20261020164250_deduplicate_provider_send_observations.sql",
    name: "deduplicate_provider_send_observations",
    statements: Object.freeze(["select 330"]),
    version: "20261020164250",
  }),
  Object.freeze({
    filename: "20261020164441_restore_sent_sequence_attribution.sql",
    name: "restore_sent_sequence_attribution",
    statements: Object.freeze(["select 331"]),
    version: "20261020164441",
  }),
  Object.freeze({
    filename: "20261020164531_correct_duplicate_physical_send_history.sql",
    name: "correct_duplicate_physical_send_history",
    statements: Object.freeze(["select 332"]),
    version: "20261020164531",
  }),
  Object.freeze({
    filename: "20261020221139_normalize_provider_nonbreaking_spaces.sql",
    name: "normalize_provider_nonbreaking_spaces",
    statements: Object.freeze(["select 333"]),
    version: "20261020221139",
  }),
  Object.freeze({
    filename: "20261021003621_load_role_candidates.sql",
    name: "load_role_candidates",
    statements: Object.freeze(["select 334"]),
    version: "20261021003621",
  }),
  Object.freeze({
    filename: "20261021003749_sourcing_strategy_analysis.sql",
    name: "sourcing_strategy_analysis",
    statements: Object.freeze(["select 335"]),
    version: "20261021003749",
  }),
  Object.freeze({
    filename: "20261021003753_sourcing_strategy_analysis_prompt_v1.sql",
    name: "sourcing_strategy_analysis_prompt_v1",
    statements: Object.freeze(["select 336"]),
    version: "20261021003753",
  }),
  Object.freeze({
    filename: "20261021042027_reconcile_stop_notification_identity.sql",
    name: "reconcile_stop_notification_identity",
    statements: Object.freeze(["select 337"]),
    version: "20261021042027",
  }),
  Object.freeze({
    filename: "20261021042258_expand_weekly_sending_policy.sql",
    name: "expand_weekly_sending_policy",
    statements: Object.freeze(["select 338"]),
    version: "20261021042258",
  }),
  Object.freeze({
    filename: "20261021083725_amend_current_sending_day_capacity.sql",
    name: "amend_current_sending_day_capacity",
    statements: Object.freeze(["select 339"]),
    version: "20261021083725",
  }),
  Object.freeze({
    filename: "20261021165008_load_role_candidate_detail.sql",
    name: "load_role_candidate_detail",
    statements: Object.freeze(["select 340"]),
    version: "20261021165008",
  }),
  Object.freeze({
    filename: "20261021233100_sourcing_stop_chat_turn.sql",
    name: "sourcing_stop_chat_turn",
    statements: Object.freeze(["select 341"]),
    version: "20261021233100",
  }),
  Object.freeze({
    filename: "20261021233200_sourcing_stop_run.sql",
    name: "sourcing_stop_run",
    statements: Object.freeze(["select 342"]),
    version: "20261021233200",
  }),
  Object.freeze({
    filename: "20261021233300_sourcing_adopt_cancelled_candidacies.sql",
    name: "sourcing_adopt_cancelled_candidacies",
    statements: Object.freeze(["select 343"]),
    version: "20261021233300",
  }),
  Object.freeze({
    filename:
      "20261022191504_wait_for_sending_window_and_complete_member_summaries.sql",
    name: "wait_for_sending_window_and_complete_member_summaries",
    statements: Object.freeze(["select 344"]),
    version: "20261022191504",
  }),
  Object.freeze({
    filename: "20261023154803_retry_retained_sending_attribution.sql",
    name: "retry_retained_sending_attribution",
    statements: Object.freeze(["select 345"]),
    version: "20261023154803",
  }),
  Object.freeze({
    filename: "20261023202918_normalize_provider_text_ampersands.sql",
    name: "normalize_provider_text_ampersands",
    statements: Object.freeze(["select 346"]),
    version: "20261023202918",
  }),
  Object.freeze({
    filename: "20261026070456_acknowledge_bounced_send_history.sql",
    name: "acknowledge_bounced_send_history",
    statements: Object.freeze(["select 347"]),
    version: "20261026070456",
  }),
  Object.freeze({
    filename: "20261026182753_readable_slack_submission_profiles.sql",
    name: "readable_slack_submission_profiles",
    statements: Object.freeze(["select 348"]),
    version: "20261026182753",
  }),
  Object.freeze({
    filename: "20261027234351_defer_expected_sending_day_reconciliation.sql",
    name: "defer_expected_sending_day_reconciliation",
    statements: Object.freeze(["select 349"]),
    version: "20261027234351",
  }),
  Object.freeze({
    filename: "20261027235255_reconcile_mailboxless_completion_identity.sql",
    name: "reconcile_mailboxless_completion_identity",
    statements: Object.freeze(["select 350"]),
    version: "20261027235255",
  }),
  Object.freeze({
    filename: "20261028000029_anchor_initial_reservations_to_first_send.sql",
    name: "anchor_initial_reservations_to_first_send",
    statements: Object.freeze(["select 351"]),
    version: "20261028000029",
  }),
  Object.freeze({
    filename: "20261028000544_allow_blank_first_email_subjects.sql",
    name: "allow_blank_first_email_subjects",
    statements: Object.freeze(["select 352"]),
    version: "20261028000544",
  }),
  Object.freeze({
    filename: "20261030175501_ordered_domain_forwarding.sql",
    name: "ordered_domain_forwarding",
    statements: Object.freeze(["select 353"]),
    version: "20261030175501",
  }),
  Object.freeze({
    filename: "20261030183436_create_company_before_role.sql",
    name: "create_company_before_role",
    statements: Object.freeze(["select 354"]),
    version: "20261030183436",
  }),
  Object.freeze({
    filename: "20261030202059_deepen_company_brain_research.sql",
    name: "deepen_company_brain_research",
    statements: Object.freeze(["select 355"]),
    version: "20261030202059",
  }),
  Object.freeze({
    filename: "20261030230042_settle_company_brain_prompt_switch.sql",
    name: "settle_company_brain_prompt_switch",
    statements: Object.freeze(["select 356"]),
    version: "20261030230042",
  }),
  Object.freeze({
    filename: "20261030230359_activate_company_brain_native_research.sql",
    name: "activate_company_brain_native_research",
    statements: Object.freeze(["select 357"]),
    version: "20261030230359",
  }),
  Object.freeze({
    filename: "20261030235629_settle_company_brain_prompt_reasoning.sql",
    name: "settle_company_brain_prompt_reasoning",
    statements: Object.freeze(["select 358"]),
    version: "20261030235629",
  }),
  Object.freeze({
    filename: "20261031000100_chat_sourcing_exa_foundation.sql",
    name: "chat_sourcing_exa_foundation",
    statements: Object.freeze(["select 359"]),
    version: "20261031000100",
  }),
  Object.freeze({
    filename: "20261031000200_role_candidates_found_by.sql",
    name: "role_candidates_found_by",
    statements: Object.freeze(["select 360"]),
    version: "20261031000200",
  }),
  Object.freeze({
    filename: "20261031000300_sourcing_chat_prompt_v24.sql",
    name: "sourcing_chat_prompt_v24",
    statements: Object.freeze(["select 361"]),
    version: "20261031000300",
  }),
  Object.freeze({
    filename: "20261031000400_exa_scan_pool_exhaustion_and_continuation.sql",
    name: "exa_scan_pool_exhaustion_and_continuation",
    statements: Object.freeze(["select 362"]),
    version: "20261031000400",
  }),
  Object.freeze({
    filename: "20261031000500_sourcing_version_requirement_labels.sql",
    name: "sourcing_version_requirement_labels",
    statements: Object.freeze(["select 363"]),
    version: "20261031000500",
  }),
  Object.freeze({
    filename: "20261031085646_protected_attribute_rule_usage_provider.sql",
    name: "protected_attribute_rule_usage_provider",
    statements: Object.freeze(["select 364"]),
    version: "20261031085646",
  }),
  Object.freeze({
    filename: "20261031090000_linkedin_imports_by_thread.sql",
    name: "linkedin_imports_by_thread",
    statements: Object.freeze(["select 365"]),
    version: "20261031090000",
  }),
  Object.freeze({
    filename: "20261101021039_exa_judge_evidence.sql",
    name: "exa_judge_evidence",
    statements: Object.freeze(["select 366"]),
    version: "20261101021039",
  }),
  Object.freeze({
    filename: "20261101021043_sourcing_profile_judgement_prompt_v3.sql",
    name: "sourcing_profile_judgement_prompt_v3",
    statements: Object.freeze(["select 367"]),
    version: "20261101021043",
  }),
  Object.freeze({
    filename: "20261101021046_sourcing_chat_prompt_v25.sql",
    name: "sourcing_chat_prompt_v25",
    statements: Object.freeze(["select 368"]),
    version: "20261101021046",
  }),
  Object.freeze({
    filename: "20261102070056_slack_card_logo_favicon_service.sql",
    name: "slack_card_logo_favicon_service",
    statements: Object.freeze(["select 369"]),
    version: "20261102070056",
  }),
  Object.freeze({
    filename: "20261102190552_add_company_brain_full_regeneration.sql",
    name: "add_company_brain_full_regeneration",
    statements: Object.freeze(["select 370"]),
    version: "20261102190552",
  }),
  Object.freeze({
    filename: "20261104015809_retry_unattempted_sending_launch.sql",
    name: "retry_unattempted_sending_launch",
    statements: Object.freeze(["select 371"]),
    version: "20261104015809",
  }),
  Object.freeze({
    filename: "20261104203823_acknowledge_bounced_attention.sql",
    name: "acknowledge_bounced_attention",
    statements: Object.freeze(["select 372"]),
    version: "20261104203823",
  }),
  Object.freeze({
    filename: "20261104205550_activate_readable_slack_transcripts.sql",
    name: "activate_readable_slack_transcripts",
    statements: Object.freeze(["select 373"]),
    version: "20261104205550",
  }),
  Object.freeze({
    filename: "20261104221555_slack_card_preview_and_logo_removal.sql",
    name: "slack_card_preview_and_logo_removal",
    statements: Object.freeze(["select 374"]),
    version: "20261104221555",
  }),
  Object.freeze({
    filename: "20261104233000_check_suppression_once_in_review_reads.sql",
    name: "check_suppression_once_in_review_reads",
    statements: Object.freeze(["select 375"]),
    version: "20261104233000",
  }),
  Object.freeze({
    filename: "20261104233100_role_candidates_page_scoped_found_by.sql",
    name: "role_candidates_page_scoped_found_by",
    statements: Object.freeze(["select 376"]),
    version: "20261104233100",
  }),
  Object.freeze({
    filename: "20261104233200_check_suppression_once_per_persist_chunk.sql",
    name: "check_suppression_once_per_persist_chunk",
    statements: Object.freeze(["select 377"]),
    version: "20261104233200",
  }),
  Object.freeze({
    filename: "20261104233300_sourcing_judgement_batch_budget.sql",
    name: "sourcing_judgement_batch_budget",
    statements: Object.freeze(["select 378"]),
    version: "20261104233300",
  }),
  Object.freeze({
    filename: "20261104233400_sourcing_chat_prompt_v26.sql",
    name: "sourcing_chat_prompt_v26",
    statements: Object.freeze(["select 379"]),
    version: "20261104233400",
  }),
  Object.freeze({
    filename: "20261104233500_speed_up_sending_reconciliation.sql",
    name: "speed_up_sending_reconciliation",
    statements: Object.freeze(["select 380"]),
    version: "20261104233500",
  }),
  Object.freeze({
    filename: "20261104233600_drop_unused_sourcing_indexes.sql",
    name: "drop_unused_sourcing_indexes",
    statements: Object.freeze(["select 381"]),
    version: "20261104233600",
  }),
  Object.freeze({
    filename: "20261104233700_sourcing_card_profiles.sql",
    name: "sourcing_card_profiles",
    statements: Object.freeze(["select 382"]),
    version: "20261104233700",
  }),
  Object.freeze({
    filename: "20261105171311_review_pending_duplicates_in_current_run.sql",
    name: "review_pending_duplicates_in_current_run",
    statements: Object.freeze(["select 383"]),
    version: "20261105171311",
  }),
  Object.freeze({
    filename: "20261109222547_exa_slack_card_display_fields.sql",
    name: "exa_slack_card_display_fields",
    statements: Object.freeze(["select 384"]),
    version: "20261109222547",
  }),
  Object.freeze({
    filename: "20261113220401_resettle_company_brain_claim_reasoning.sql",
    name: "resettle_company_brain_claim_reasoning",
    statements: Object.freeze(["select 385"]),
    version: "20261113220401",
  }),
  Object.freeze({
    filename: "20261113230000_agent_conversation_storage.sql",
    name: "agent_conversation_storage",
    statements: Object.freeze(["select 386"]),
    version: "20261113230000",
  }),
  Object.freeze({
    filename: "20261113230100_agent_tool_reads.sql",
    name: "agent_tool_reads",
    statements: Object.freeze(["select 387"]),
    version: "20261113230100",
  }),
  Object.freeze({
    filename: "20261113230200_stop_sourcing_runs_of_inactive_requesters.sql",
    name: "stop_sourcing_runs_of_inactive_requesters",
    statements: Object.freeze(["select 388"]),
    version: "20261113230200",
  }),
  Object.freeze({
    filename: "20261113230300_agent_turn_runtime.sql",
    name: "agent_turn_runtime",
    statements: Object.freeze(["select 389"]),
    version: "20261113230300",
  }),
  Object.freeze({
    filename: "20261113230400_chat_pilot_enrollment.sql",
    name: "chat_pilot_enrollment",
    statements: Object.freeze(["select 390"]),
    version: "20261113230400",
  }),
  Object.freeze({
    filename: "20261113230500_agent_proposed_actions.sql",
    name: "agent_proposed_actions",
    statements: Object.freeze(["select 391"]),
    version: "20261113230500",
  }),
  Object.freeze({
    filename: "20261113230600_agent_transcript_retention.sql",
    name: "agent_transcript_retention",
    statements: Object.freeze(["select 392"]),
    version: "20261113230600",
  }),
  Object.freeze({
    filename: "20261113230700_agent_sourcing_reads.sql",
    name: "agent_sourcing_reads",
    statements: Object.freeze(["select 393"]),
    version: "20261113230700",
  }),
  Object.freeze({
    filename: "20261113230800_record_ai_run_cost.sql",
    name: "record_ai_run_cost",
    statements: Object.freeze(["select 394"]),
    version: "20261113230800",
  }),
  Object.freeze({
    filename: "20261113230900_agent_job_watches.sql",
    name: "agent_job_watches",
    statements: Object.freeze(["select 395"]),
    version: "20261113230900",
  }),
  Object.freeze({
    filename: "20261113231000_agent_audit_context.sql",
    name: "agent_audit_context",
    statements: Object.freeze(["select 396"]),
    version: "20261113231000",
  }),
  Object.freeze({
    filename: "20261114185836_notify_interested_replies_in_slack.sql",
    name: "notify_interested_replies_in_slack",
    statements: Object.freeze(["select 397"]),
    version: "20261114185836",
  }),
  Object.freeze({
    filename: "20261116100000_agent_sourcing_briefs.sql",
    name: "agent_sourcing_briefs",
    statements: Object.freeze(["select 398"]),
    version: "20261116100000",
  }),
  Object.freeze({
    filename: "20261116100100_agent_company_lookup.sql",
    name: "agent_company_lookup",
    statements: Object.freeze(["select 399"]),
    version: "20261116100100",
  }),
  Object.freeze({
    filename: "20261116100200_agent_chat_turn_prompt_v2.sql",
    name: "agent_chat_turn_prompt_v2",
    statements: Object.freeze(["select 400"]),
    version: "20261116100200",
  }),
  Object.freeze({
    filename: "20261116100300_sourcing_hidden_judgement_verdicts.sql",
    name: "sourcing_hidden_judgement_verdicts",
    statements: Object.freeze(["select 401"]),
    version: "20261116100300",
  }),
  Object.freeze({
    filename: "20261116100400_agent_sourcing_search.sql",
    name: "agent_sourcing_search",
    statements: Object.freeze(["select 402"]),
    version: "20261116100400",
  }),
  Object.freeze({
    filename: "20261116100500_agent_chat_turn_prompt_v3.sql",
    name: "agent_chat_turn_prompt_v3",
    statements: Object.freeze(["select 403"]),
    version: "20261116100500",
  }),
  Object.freeze({
    filename: "20261116100600_agent_pack_review.sql",
    name: "agent_pack_review",
    statements: Object.freeze(["select 404"]),
    version: "20261116100600",
  }),
  Object.freeze({
    filename: "20261116100700_agent_sourcing_find_more.sql",
    name: "agent_sourcing_find_more",
    statements: Object.freeze(["select 405"]),
    version: "20261116100700",
  }),
  Object.freeze({
    filename: "20261116100800_agent_chat_turn_prompt_v4.sql",
    name: "agent_chat_turn_prompt_v4",
    statements: Object.freeze(["select 406"]),
    version: "20261116100800",
  }),
  Object.freeze({
    filename: "20261116100900_agent_batch_decision_context.sql",
    name: "agent_batch_decision_context",
    statements: Object.freeze(["select 407"]),
    version: "20261116100900",
  }),
  Object.freeze({
    filename: "20261116101000_agent_chat_turn_prompt_v5.sql",
    name: "agent_chat_turn_prompt_v5",
    statements: Object.freeze(["select 408"]),
    version: "20261116101000",
  }),
  Object.freeze({
    filename: "20261116101100_chat_rollout.sql",
    name: "chat_rollout",
    statements: Object.freeze(["select 409"]),
    version: "20261116101100",
  }),
  Object.freeze({
    filename:
      "20261116101200_archive_system_instantly_connection_provenance.sql",
    name: "archive_system_instantly_connection_provenance",
    statements: Object.freeze(["select 410"]),
    version: "20261116101200",
  }),
  Object.freeze({
    filename: "20261116101300_agent_chat_turn_prompt_v6.sql",
    name: "agent_chat_turn_prompt_v6",
    statements: Object.freeze(["select 411"]),
    version: "20261116101300",
  }),
  Object.freeze({
    filename: "20261116101400_role_activation.sql",
    name: "role_activation",
    statements: Object.freeze(["select 412"]),
    version: "20261116101400",
  }),
  Object.freeze({
    filename: "20261116101500_agent_chat_turn_prompt_v7.sql",
    name: "agent_chat_turn_prompt_v7",
    statements: Object.freeze(["select 413"]),
    version: "20261116101500",
  }),
  Object.freeze({
    filename: "20261116101600_agent_chat_turn_prompt_v8.sql",
    name: "agent_chat_turn_prompt_v8",
    statements: Object.freeze(["select 414"]),
    version: "20261116101600",
  }),
  Object.freeze({
    filename: "20261116161317_agent_chat_turn_prompt_v9.sql",
    name: "agent_chat_turn_prompt_v9",
    statements: Object.freeze(["select 415"]),
    version: "20261116161317",
  }),
  Object.freeze({
    filename: "20261116181739_agent_chat_turn_prompt_v10.sql",
    name: "agent_chat_turn_prompt_v10",
    statements: Object.freeze(["select 416"]),
    version: "20261116181739",
  }),
  Object.freeze({
    filename: "20261116211246_agent_sourcing_brief_v2.sql",
    name: "agent_sourcing_brief_v2",
    statements: Object.freeze(["select 417"]),
    version: "20261116211246",
  }),
  Object.freeze({
    filename: "20261117023118_agent_chat_turn_prompt_v11.sql",
    name: "agent_chat_turn_prompt_v11",
    statements: Object.freeze(["select 418"]),
    version: "20261117023118",
  }),
  Object.freeze({
    filename: "20261117024927_guard_historical_reply_ownership.sql",
    name: "guard_historical_reply_ownership",
    statements: Object.freeze(["select 419"]),
    version: "20261117024927",
  }),
  Object.freeze({
    filename: "20261117024934_add_client_mailbox_origin_and_capacity.sql",
    name: "add_client_mailbox_origin_and_capacity",
    statements: Object.freeze(["select 420"]),
    version: "20261117024934",
  }),
  Object.freeze({
    filename: "20261117024942_add_reply_ownership_followup_holds.sql",
    name: "add_reply_ownership_followup_holds",
    statements: Object.freeze(["select 421"]),
    version: "20261117024942",
  }),
  Object.freeze({
    filename: "20261117024949_add_historical_reply_review.sql",
    name: "add_historical_reply_review",
    statements: Object.freeze(["select 422"]),
    version: "20261117024949",
  }),
  Object.freeze({
    filename: "20261117024959_share_mailbox_capacity_with_triage_replies.sql",
    name: "share_mailbox_capacity_with_triage_replies",
    statements: Object.freeze(["select 423"]),
    version: "20261117024959",
  }),
  Object.freeze({
    filename: "20261117030944_add_client_mailbox_connection_lifecycle.sql",
    name: "add_client_mailbox_connection_lifecycle",
    statements: Object.freeze(["select 424"]),
    version: "20261117030944",
  }),
  Object.freeze({
    filename: "20261117030957_activate_client_mailbox_sending.sql",
    name: "activate_client_mailbox_sending",
    statements: Object.freeze(["select 425"]),
    version: "20261117030957",
  }),
  Object.freeze({
    filename: "20261117030958_guard_client_mailbox_inbound_privacy.sql",
    name: "guard_client_mailbox_inbound_privacy",
    statements: Object.freeze(["select 426"]),
    version: "20261117030958",
  }),
  Object.freeze({
    filename: "20261117094324_bound_historical_reply_review_candidates.sql",
    name: "bound_historical_reply_review_candidates",
    statements: Object.freeze(["select 427"]),
    version: "20261117094324",
  }),
  Object.freeze({
    filename: "20261117234325_fill_sourcing_packs_with_reviewable_matches.sql",
    name: "fill_sourcing_packs_with_reviewable_matches",
    statements: Object.freeze(["select 428"]),
    version: "20261117234325",
  }),
  Object.freeze({
    filename: "20261117235407_show_candidate_pack_history.sql",
    name: "show_candidate_pack_history",
    statements: Object.freeze(["select 429"]),
    version: "20261117235407",
  }),
  Object.freeze({
    filename: "20261118002151_qualify_pack_repeats_in_current_search.sql",
    name: "qualify_pack_repeats_in_current_search",
    statements: Object.freeze(["select 430"]),
    version: "20261118002151",
  }),
  Object.freeze({
    filename: "20261118015625_agent_chat_turn_prompt_v12.sql",
    name: "agent_chat_turn_prompt_v12",
    statements: Object.freeze(["select 431"]),
    version: "20261118015625",
  }),
  Object.freeze({
    filename: "20261118022803_activate_agent_chat_turn_prompt_v12.sql",
    name: "activate_agent_chat_turn_prompt_v12",
    statements: Object.freeze(["select 432"]),
    version: "20261118022803",
  }),
  Object.freeze({
    filename: "20261118161009_switch_candidate_review_decisions.sql",
    name: "switch_candidate_review_decisions",
    statements: Object.freeze(["select 433"]),
    version: "20261118161009",
  }),
  Object.freeze({
    filename: "20261118161124_candidate_rejection_reasons.sql",
    name: "candidate_rejection_reasons",
    statements: Object.freeze(["select 434"]),
    version: "20261118161124",
  }),
  Object.freeze({
    filename: "20261118221512_attribute_late_send_webhooks_by_email_id.sql",
    name: "attribute_late_send_webhooks_by_email_id",
    statements: Object.freeze(["select 435"]),
    version: "20261118221512",
  }),
  Object.freeze({
    filename: "20261119165636_autonomous_sourcing_foundation.sql",
    name: "autonomous_sourcing_foundation",
    statements: Object.freeze(["select 436"]),
    version: "20261119165636",
  }),
  Object.freeze({
    filename: "20261119192931_autonomous_sourcing_cycle_targets.sql",
    name: "autonomous_sourcing_cycle_targets",
    statements: Object.freeze(["select 437"]),
    version: "20261119192931",
  }),
  Object.freeze({
    filename: "20261119224220_autonomous_sourcing_personas.sql",
    name: "autonomous_sourcing_personas",
    statements: Object.freeze(["select 438"]),
    version: "20261119224220",
  }),
  Object.freeze({
    filename: "20261120005345_autonomous_sourcing_searches.sql",
    name: "autonomous_sourcing_searches",
    statements: Object.freeze(["select 439"]),
    version: "20261120005345",
  }),
  Object.freeze({
    filename: "20261120034822_autonomous_sourcing_judgement.sql",
    name: "autonomous_sourcing_judgement",
    statements: Object.freeze(["select 440"]),
    version: "20261120034822",
  }),
  Object.freeze({
    filename: "20261120060438_autonomous_sourcing_review.sql",
    name: "autonomous_sourcing_review",
    statements: Object.freeze(["select 441"]),
    version: "20261120060438",
  }),
  Object.freeze({
    filename: "20261120100743_candidacy_origin_reads.sql",
    name: "candidacy_origin_reads",
    statements: Object.freeze(["select 442"]),
    version: "20261120100743",
  }),
  Object.freeze({
    filename: "20261120105203_activate_autonomous_sourcing_persona_prompt.sql",
    name: "activate_autonomous_sourcing_persona_prompt",
    statements: Object.freeze(["select 443"]),
    version: "20261120105203",
  }),
  Object.freeze({
    filename:
      "20261120105207_activate_autonomous_sourcing_judgement_prompt.sql",
    name: "activate_autonomous_sourcing_judgement_prompt",
    statements: Object.freeze(["select 444"]),
    version: "20261120105207",
  }),
  Object.freeze({
    filename: "20261120142206_autonomous_sourcing_target_list.sql",
    name: "autonomous_sourcing_target_list",
    statements: Object.freeze(["select 445"]),
    version: "20261120142206",
  }),
  Object.freeze({
    filename: "20261120180147_autonomous_sourcing_target_list_edits.sql",
    name: "autonomous_sourcing_target_list_edits",
    statements: Object.freeze(["select 446"]),
    version: "20261120180147",
  }),
  Object.freeze({
    filename: "20261120212413_autonomous_sourcing_exclusions.sql",
    name: "autonomous_sourcing_exclusions",
    statements: Object.freeze(["select 447"]),
    version: "20261120212413",
  }),
  Object.freeze({
    filename: "20261121004532_autonomous_sourcing_member_companies.sql",
    name: "autonomous_sourcing_member_companies",
    statements: Object.freeze(["select 448"]),
    version: "20261121004532",
  }),
  Object.freeze({
    filename: "20261121065835_autonomous_sourcing_target_company_prompt.sql",
    name: "autonomous_sourcing_target_company_prompt",
    statements: Object.freeze(["select 449"]),
    version: "20261121065835",
  }),
  Object.freeze({
    filename: "20261121073846_autonomous_sourcing_target_list_builds.sql",
    name: "autonomous_sourcing_target_list_builds",
    statements: Object.freeze(["select 450"]),
    version: "20261121073846",
  }),
  Object.freeze({
    filename:
      "20261121141532_activate_autonomous_sourcing_target_company_prompt.sql",
    name: "activate_autonomous_sourcing_target_company_prompt",
    statements: Object.freeze(["select 451"]),
    version: "20261121141532",
  }),
  Object.freeze({
    filename:
      "20261121160531_autonomous_sourcing_target_list_answer_detail.sql",
    name: "autonomous_sourcing_target_list_answer_detail",
    statements: Object.freeze(["select 452"]),
    version: "20261121160531",
  }),
  Object.freeze({
    filename: "20261121174920_autonomous_sourcing_reject_sample.sql",
    name: "autonomous_sourcing_reject_sample",
    statements: Object.freeze(["select 453"]),
    version: "20261121174920",
  }),
  Object.freeze({
    filename: "20261121181806_redact_unreviewed_autonomous_rejects.sql",
    name: "redact_unreviewed_autonomous_rejects",
    statements: Object.freeze(["select 454"]),
    version: "20261121181806",
  }),
  Object.freeze({
    filename: "20261121201241_autonomous_sourcing_learnings.sql",
    name: "autonomous_sourcing_learnings",
    statements: Object.freeze(["select 455"]),
    version: "20261121201241",
  }),
  Object.freeze({
    filename: "20261121232126_autonomous_sourcing_learning_prompt.sql",
    name: "autonomous_sourcing_learning_prompt",
    statements: Object.freeze(["select 456"]),
    version: "20261121232126",
  }),
  Object.freeze({
    filename: "20261121232130_autonomous_sourcing_learning_runs.sql",
    name: "autonomous_sourcing_learning_runs",
    statements: Object.freeze(["select 457"]),
    version: "20261121232130",
  }),
  Object.freeze({
    filename: "20261122023718_autonomous_sourcing_approval_learning.sql",
    name: "autonomous_sourcing_approval_learning",
    statements: Object.freeze(["select 458"]),
    version: "20261122023718",
  }),
  Object.freeze({
    filename: "20261122031757_autonomous_sourcing_feedback_prompts.sql",
    name: "autonomous_sourcing_feedback_prompts",
    statements: Object.freeze(["select 459"]),
    version: "20261122031757",
  }),
  Object.freeze({
    filename: "20261122060829_autonomous_sourcing_advance.sql",
    name: "autonomous_sourcing_advance",
    statements: Object.freeze(["select 460"]),
    version: "20261122060829",
  }),
  Object.freeze({
    filename: "20261122093950_autonomous_sourcing_role_brain_suggestions.sql",
    name: "autonomous_sourcing_role_brain_suggestions",
    statements: Object.freeze(["select 461"]),
    version: "20261122093950",
  }),
  Object.freeze({
    filename: "20261122125555_autonomous_sourcing_activity.sql",
    name: "autonomous_sourcing_activity",
    statements: Object.freeze(["select 462"]),
    version: "20261122125555",
  }),
  Object.freeze({
    filename: "20261122154202_market_company_tracking.sql",
    name: "market_company_tracking",
    statements: Object.freeze(["select 463"]),
    version: "20261122154202",
  }),
  Object.freeze({
    filename: "20261122204847_market_headcount_backfill.sql",
    name: "market_headcount_backfill",
    statements: Object.freeze(["select 464"]),
    version: "20261122204847",
  }),
  Object.freeze({
    filename: "20261123020601_market_company_snapshots.sql",
    name: "market_company_snapshots",
    statements: Object.freeze(["select 465"]),
    version: "20261123020601",
  }),
  Object.freeze({
    filename: "20261123043434_market_signals.sql",
    name: "market_signals",
    statements: Object.freeze(["select 466"]),
    version: "20261123043434",
  }),
  Object.freeze({
    filename: "20261123072852_market_news_research_prompt.sql",
    name: "market_news_research_prompt",
    statements: Object.freeze(["select 467"]),
    version: "20261123072852",
  }),
  Object.freeze({
    filename: "20261123082723_market_news_research.sql",
    name: "market_news_research",
    statements: Object.freeze(["select 468"]),
    version: "20261123082723",
  }),
  Object.freeze({
    filename: "20261123113000_activate_market_news_research_prompt.sql",
    name: "activate_market_news_research_prompt",
    statements: Object.freeze(["select 469"]),
    version: "20261123113000",
  }),
  Object.freeze({
    filename:
      "20261123132103_activate_autonomous_sourcing_feedback_prompts.sql",
    name: "activate_autonomous_sourcing_feedback_prompts",
    statements: Object.freeze(["select 470"]),
    version: "20261123132103",
  }),
  Object.freeze({
    filename: "20261123161238_activate_autonomous_sourcing_learning_prompt.sql",
    name: "activate_autonomous_sourcing_learning_prompt",
    statements: Object.freeze(["select 471"]),
    version: "20261123161238",
  }),
  Object.freeze({
    filename: "20261123191615_autonomous_sourcing_market_group.sql",
    name: "autonomous_sourcing_market_group",
    statements: Object.freeze(["select 472"]),
    version: "20261123191615",
  }),
  Object.freeze({
    filename: "20261123224907_market_signal_reads.sql",
    name: "market_signal_reads",
    statements: Object.freeze(["select 473"]),
    version: "20261123224907",
  }),
  Object.freeze({
    filename: "20261124031110_autonomous_sourcing_policy_changes.sql",
    name: "autonomous_sourcing_policy_changes",
    statements: Object.freeze(["select 474"]),
    version: "20261124031110",
  }),
  Object.freeze({
    filename: "20261124072003_autonomous_sourcing_policy_remaining_limits.sql",
    name: "autonomous_sourcing_policy_remaining_limits",
    statements: Object.freeze(["select 475"]),
    version: "20261124072003",
  }),
  Object.freeze({
    filename: "20261124163534_autonomous_sourcing_review_metrics.sql",
    name: "autonomous_sourcing_review_metrics",
    statements: Object.freeze(["select 476"]),
    version: "20261124163534",
  }),
  Object.freeze({
    filename: "20261125001916_autonomous_sourcing_outcome_metrics.sql",
    name: "autonomous_sourcing_outcome_metrics",
    statements: Object.freeze(["select 477"]),
    version: "20261125001916",
  }),
  Object.freeze({
    filename: "20261125070945_autonomous_sourcing_judge_replay.sql",
    name: "autonomous_sourcing_judge_replay",
    statements: Object.freeze(["select 478"]),
    version: "20261125070945",
  }),
  Object.freeze({
    filename: "20261125120319_autonomous_sourcing_learning_replay.sql",
    name: "autonomous_sourcing_learning_replay",
    statements: Object.freeze(["select 479"]),
    version: "20261125120319",
  }),
  Object.freeze({
    filename: "20261126213800_calcom_connections.sql",
    name: "calcom_connections",
    statements: Object.freeze(["select 480"]),
    version: "20261126213800",
  }),
  Object.freeze({
    filename: "20261126213900_calcom_bookings.sql",
    name: "calcom_bookings",
    statements: Object.freeze(["select 481"]),
    version: "20261126213900",
  }),
  Object.freeze({
    filename: "20261126214000_calcom_personal_booking_links.sql",
    name: "calcom_personal_booking_links",
    statements: Object.freeze(["select 482"]),
    version: "20261126214000",
  }),
  Object.freeze({
    filename: "20261126214100_calcom_booking_alerts_and_tasks.sql",
    name: "calcom_booking_alerts_and_tasks",
    statements: Object.freeze(["select 483"]),
    version: "20261126214100",
  }),
  Object.freeze({
    filename: "20261126214200_calcom_unbooked_candidate_tasks.sql",
    name: "calcom_unbooked_candidate_tasks",
    statements: Object.freeze(["select 484"]),
    version: "20261126214200",
  }),
  Object.freeze({
    filename: "20261127011544_autonomous_sourcing_company_stage.sql",
    name: "autonomous_sourcing_company_stage",
    statements: Object.freeze(["select 485"]),
    version: "20261127011544",
  }),
  Object.freeze({
    filename: "20261127024117_pro_671_role_brain_seniority_band.sql",
    name: "pro_671_role_brain_seniority_band",
    statements: Object.freeze(["select 486"]),
    version: "20261127024117",
  }),
  Object.freeze({
    filename: "20261127041922_pro_671_band_gates_cycles.sql",
    name: "pro_671_band_gates_cycles",
    statements: Object.freeze(["select 487"]),
    version: "20261127041922",
  }),
  Object.freeze({
    filename: "20261127053514_pro_671_persona_band.sql",
    name: "pro_671_persona_band",
    statements: Object.freeze(["select 488"]),
    version: "20261127053514",
  }),
  Object.freeze({
    filename: "20261127071815_pro_671_judge_band.sql",
    name: "pro_671_judge_band",
    statements: Object.freeze(["select 489"]),
    version: "20261127071815",
  }),
  Object.freeze({
    filename: "20261127080100_linkedin_sequence_authoring.sql",
    name: "linkedin_sequence_authoring",
    statements: Object.freeze(["select 490"]),
    version: "20261127080100",
  }),
  Object.freeze({
    filename: "20261127080200_client_linkedin_connection_lifecycle.sql",
    name: "client_linkedin_connection_lifecycle",
    statements: Object.freeze(["select 491"]),
    version: "20261127080200",
  }),
  Object.freeze({
    filename: "20261127080300_install_verified_linkedin_sequence_contexts.sql",
    name: "install_verified_linkedin_sequence_contexts",
    statements: Object.freeze(["select 492"]),
    version: "20261127080300",
  }),
  Object.freeze({
    filename: "20261127080400_linkedin_candidate_admission.sql",
    name: "linkedin_candidate_admission",
    statements: Object.freeze(["select 493"]),
    version: "20261127080400",
  }),
  Object.freeze({
    filename: "20261127080500_linkedin_inactive_stage_preparation.sql",
    name: "linkedin_inactive_stage_preparation",
    statements: Object.freeze(["select 494"]),
    version: "20261127080500",
  }),
  Object.freeze({
    filename: "20261127080600_retire_heyreach_csv_runtime.sql",
    name: "retire_heyreach_csv_runtime",
    statements: Object.freeze(["select 495"]),
    version: "20261127080600",
  }),
  Object.freeze({
    filename: "20261127080700_linkedin_members_facts.sql",
    name: "linkedin_members_facts",
    statements: Object.freeze(["select 496"]),
    version: "20261127080700",
  }),
  Object.freeze({
    filename: "20261127080800_linkedin_inbox_polling_transport.sql",
    name: "linkedin_inbox_polling_transport",
    statements: Object.freeze(["select 497"]),
    version: "20261127080800",
  }),
  Object.freeze({
    filename: "20261127080900_linkedin_delivery_participation_ledger.sql",
    name: "linkedin_delivery_participation_ledger",
    statements: Object.freeze(["select 498"]),
    version: "20261127080900",
  }),
  Object.freeze({
    filename: "20261127081000_linkedin_local_control_authority.sql",
    name: "linkedin_local_control_authority",
    statements: Object.freeze(["select 499"]),
    version: "20261127081000",
  }),
  Object.freeze({
    filename: "20261127081100_linkedin_remote_control_execution.sql",
    name: "linkedin_remote_control_execution",
    statements: Object.freeze(["select 500"]),
    version: "20261127081100",
  }),
  Object.freeze({
    filename: "20261127081200_linkedin_sender_incident_tasks.sql",
    name: "linkedin_sender_incident_tasks",
    statements: Object.freeze(["select 501"]),
    version: "20261127081200",
  }),
  Object.freeze({
    filename: "20261127081300_linkedin_reply_capture.sql",
    name: "linkedin_reply_capture",
    statements: Object.freeze(["select 502"]),
    version: "20261127081300",
  }),
  Object.freeze({
    filename: "20261127081400_linkedin_triage_reply.sql",
    name: "linkedin_triage_reply",
    statements: Object.freeze(["select 503"]),
    version: "20261127081400",
  }),
  Object.freeze({
    filename: "20261127081500_linkedin_delivery_authority_and_capacity.sql",
    name: "linkedin_delivery_authority_and_capacity",
    statements: Object.freeze(["select 504"]),
    version: "20261127081500",
  }),
  Object.freeze({
    filename: "20261127081600_linkedin_delivery_dispatch.sql",
    name: "linkedin_delivery_dispatch",
    statements: Object.freeze(["select 505"]),
    version: "20261127081600",
  }),
  Object.freeze({
    filename: "20261127081700_linkedin_company_workspace_link.sql",
    name: "linkedin_company_workspace_link",
    statements: Object.freeze(["select 506"]),
    version: "20261127081700",
  }),
  Object.freeze({
    filename: "20261129093717_landing_search_requests.sql",
    name: "landing_search_requests",
    statements: Object.freeze(["select 507"]),
    version: "20261129093717",
  }),
  Object.freeze({
    filename: "20261129105209_autonomous_sourcing_persona_mode.sql",
    name: "autonomous_sourcing_persona_mode",
    statements: Object.freeze(["select 508"]),
    version: "20261129105209",
  }),
  Object.freeze({
    filename: "20261129121209_autonomous_sourcing_brief_snapshot.sql",
    name: "autonomous_sourcing_brief_snapshot",
    statements: Object.freeze(["select 509"]),
    version: "20261129121209",
  }),
  Object.freeze({
    filename: "20261129130512_autonomous_sourcing_role_personas.sql",
    name: "autonomous_sourcing_role_personas",
    statements: Object.freeze(["select 510"]),
    version: "20261129130512",
  }),
  Object.freeze({
    filename: "20261129133957_autonomous_sourcing_persona_writer.sql",
    name: "autonomous_sourcing_persona_writer",
    statements: Object.freeze(["select 511"]),
    version: "20261129133957",
  }),
  Object.freeze({
    filename: "20261129145229_autonomous_sourcing_role_persona_edits.sql",
    name: "autonomous_sourcing_role_persona_edits",
    statements: Object.freeze(["select 512"]),
    version: "20261129145229",
  }),
  Object.freeze({
    filename: "20261129162814_autonomous_sourcing_persona_search_plan.sql",
    name: "autonomous_sourcing_persona_search_plan",
    statements: Object.freeze(["select 513"]),
    version: "20261129162814",
  }),
  Object.freeze({
    filename: "20261129175350_autonomous_sourcing_persona_search_run.sql",
    name: "autonomous_sourcing_persona_search_run",
    statements: Object.freeze(["select 514"]),
    version: "20261129175350",
  }),
  Object.freeze({
    filename: "20261129200342_autonomous_sourcing_role_persona_upkeep.sql",
    name: "autonomous_sourcing_role_persona_upkeep",
    statements: Object.freeze(["select 515"]),
    version: "20261129200342",
  }),
  Object.freeze({
    filename: "20261129214437_autonomous_sourcing_persona_cycle.sql",
    name: "autonomous_sourcing_persona_cycle",
    statements: Object.freeze(["select 516"]),
    version: "20261129214437",
  }),
  Object.freeze({
    filename: "20261129235314_autonomous_sourcing_auto_start.sql",
    name: "autonomous_sourcing_auto_start",
    statements: Object.freeze(["select 517"]),
    version: "20261129235314",
  }),
  Object.freeze({
    filename: "20261130022912_autonomous_sourcing_fit_judge.sql",
    name: "autonomous_sourcing_fit_judge",
    statements: Object.freeze(["select 518"]),
    version: "20261130022912",
  }),
  Object.freeze({
    filename: "20261130041901_autonomous_sourcing_next_round.sql",
    name: "autonomous_sourcing_next_round",
    statements: Object.freeze(["select 519"]),
    version: "20261130041901",
  }),
  Object.freeze({
    filename: "20261130055611_autonomous_sourcing_move_read.sql",
    name: "autonomous_sourcing_move_read",
    statements: Object.freeze(["select 520"]),
    version: "20261130055611",
  }),
  Object.freeze({
    filename: "20261130074140_autonomous_sourcing_one_click_review.sql",
    name: "autonomous_sourcing_one_click_review",
    statements: Object.freeze(["select 521"]),
    version: "20261130074140",
  }),
  Object.freeze({
    filename: "20261130105750_autonomous_sourcing_fit_judge_replay.sql",
    name: "autonomous_sourcing_fit_judge_replay",
    statements: Object.freeze(["select 522"]),
    version: "20261130105750",
  }),
  Object.freeze({
    filename: "20261130123050_autonomous_sourcing_role_review_queue.sql",
    name: "autonomous_sourcing_role_review_queue",
    statements: Object.freeze(["select 523"]),
    version: "20261130123050",
  }),
  Object.freeze({
    filename: "20261130133836_autonomous_sourcing_persona_lessons.sql",
    name: "autonomous_sourcing_persona_lessons",
    statements: Object.freeze(["select 524"]),
    version: "20261130133836",
  }),
  Object.freeze({
    filename: "20261130133837_client_connect_invitations.sql",
    name: "client_connect_invitations",
    statements: Object.freeze(["select 525"]),
    version: "20261130133837",
  }),
  Object.freeze({
    filename: "20261130133838_mcp_oauth.sql",
    name: "mcp_oauth",
    statements: Object.freeze(["select 526"]),
    version: "20261130133838",
  }),
  Object.freeze({
    filename: "20261130133839_client_connect_consent.sql",
    name: "client_connect_consent",
    statements: Object.freeze(["select 527"]),
    version: "20261130133839",
  }),
  Object.freeze({
    filename: "20261130133840_client_connection_calls.sql",
    name: "client_connection_calls",
    statements: Object.freeze(["select 528"]),
    version: "20261130133840",
  }),
  Object.freeze({
    filename: "20261130133841_client_connection_controls.sql",
    name: "client_connection_controls",
    statements: Object.freeze(["select 529"]),
    version: "20261130133841",
  }),
  Object.freeze({
    filename: "20261130133842_context_items.sql",
    name: "context_items",
    statements: Object.freeze(["select 530"]),
    version: "20261130133842",
  }),
  Object.freeze({
    filename: "20261130133843_context_requests.sql",
    name: "context_requests",
    statements: Object.freeze(["select 531"]),
    version: "20261130133843",
  }),
  Object.freeze({
    filename: "20261130133844_context_sync_tools.sql",
    name: "context_sync_tools",
    statements: Object.freeze(["select 532"]),
    version: "20261130133844",
  }),
  Object.freeze({
    filename: "20261130133845_context_manual_items.sql",
    name: "context_manual_items",
    statements: Object.freeze(["select 533"]),
    version: "20261130133845",
  }),
  Object.freeze({
    filename: "20261130133846_context_brains.sql",
    name: "context_brains",
    statements: Object.freeze(["select 534"]),
    version: "20261130133846",
  }),
  Object.freeze({
    filename: "20261130133847_context_item_extraction.sql",
    name: "context_item_extraction",
    statements: Object.freeze(["select 535"]),
    version: "20261130133847",
  }),
  Object.freeze({
    filename: "20261130133848_context_brain_builds.sql",
    name: "context_brain_builds",
    statements: Object.freeze(["select 536"]),
    version: "20261130133848",
  }),
  Object.freeze({
    filename: "20261130133849_role_context_brain_builds.sql",
    name: "role_context_brain_builds",
    statements: Object.freeze(["select 537"]),
    version: "20261130133849",
  }),
  Object.freeze({
    filename: "20261130133850_context_retention.sql",
    name: "context_retention",
    statements: Object.freeze(["select 538"]),
    version: "20261130133850",
  }),
  Object.freeze({
    filename: "20261130133851_context_follow_ups.sql",
    name: "context_follow_ups",
    statements: Object.freeze(["select 539"]),
    version: "20261130133851",
  }),
  Object.freeze({
    filename: "20261130133852_talent_intelligence_foundation.sql",
    name: "talent_intelligence_foundation",
    statements: Object.freeze(["select 540"]),
    version: "20261130133852",
  }),
  Object.freeze({
    filename: "20261130133853_talent_intelligence_role_brief.sql",
    name: "talent_intelligence_role_brief",
    statements: Object.freeze(["select 541"]),
    version: "20261130133853",
  }),
  Object.freeze({
    filename: "20261130133854_talent_intelligence_company_tracking.sql",
    name: "talent_intelligence_company_tracking",
    statements: Object.freeze(["select 542"]),
    version: "20261130133854",
  }),
  Object.freeze({
    filename: "20261130133855_talent_intelligence_market_refresh_runs.sql",
    name: "talent_intelligence_market_refresh_runs",
    statements: Object.freeze(["select 543"]),
    version: "20261130133855",
  }),
  Object.freeze({
    filename: "20261130133856_talent_intelligence_news_signal_kinds.sql",
    name: "talent_intelligence_news_signal_kinds",
    statements: Object.freeze(["select 544"]),
    version: "20261130133856",
  }),
  Object.freeze({
    filename: "20261130133857_talent_intelligence_company_enrichment.sql",
    name: "talent_intelligence_company_enrichment",
    statements: Object.freeze(["select 545"]),
    version: "20261130133857",
  }),
  Object.freeze({
    filename: "20261130133858_talent_intelligence_career_facts.sql",
    name: "talent_intelligence_career_facts",
    statements: Object.freeze(["select 546"]),
    version: "20261130133858",
  }),
  Object.freeze({
    filename: "20261130133859_talent_intelligence_data_signal_kinds.sql",
    name: "talent_intelligence_data_signal_kinds",
    statements: Object.freeze(["select 547"]),
    version: "20261130133859",
  }),
  Object.freeze({
    filename: "20261130133900_talent_intelligence_company_as_of.sql",
    name: "talent_intelligence_company_as_of",
    statements: Object.freeze(["select 548"]),
    version: "20261130133900",
  }),
  Object.freeze({
    filename: "20261130133901_talent_intelligence_tenure_baselines.sql",
    name: "talent_intelligence_tenure_baselines",
    statements: Object.freeze(["select 549"]),
    version: "20261130133901",
  }),
  Object.freeze({
    filename: "20261130133902_talent_intelligence_profile_refresh.sql",
    name: "talent_intelligence_profile_refresh",
    statements: Object.freeze(["select 550"]),
    version: "20261130133902",
  }),
  Object.freeze({
    filename: "20261130133903_talent_intelligence_outcome_events.sql",
    name: "talent_intelligence_outcome_events",
    statements: Object.freeze(["select 551"]),
    version: "20261130133903",
  }),
  Object.freeze({
    filename: "20261130133904_talent_intelligence_role_openness.sql",
    name: "talent_intelligence_role_openness",
    statements: Object.freeze(["select 552"]),
    version: "20261130133904",
  }),
  Object.freeze({
    filename: "20261130133905_talent_intelligence_role_talent_studies.sql",
    name: "talent_intelligence_role_talent_studies",
    statements: Object.freeze(["select 553"]),
    version: "20261130133905",
  }),
  Object.freeze({
    filename: "20261130133906_talent_intelligence_outcome_stats.sql",
    name: "talent_intelligence_outcome_stats",
    statements: Object.freeze(["select 554"]),
    version: "20261130133906",
  }),
  Object.freeze({
    filename: "20261130133907_talent_intelligence_talent_pool.sql",
    name: "talent_intelligence_talent_pool",
    statements: Object.freeze(["select 555"]),
    version: "20261130133907",
  }),
  Object.freeze({
    filename:
      "20261130143747_talent_intelligence_role_target_recommendations.sql",
    name: "talent_intelligence_role_target_recommendations",
    statements: Object.freeze(["select 556"]),
    version: "20261130143747",
  }),
  Object.freeze({
    filename: "20261203043659_landing_waitlist_intake.sql",
    name: "landing_waitlist_intake",
    statements: Object.freeze(["select 557"]),
    version: "20261203043659",
  }),
  Object.freeze({
    filename: "20261205093105_candidate_compensation_estimates.sql",
    name: "candidate_compensation_estimates",
    statements: Object.freeze(["select 558"]),
    version: "20261205093105",
  }),
  Object.freeze({
    filename: "20261205093624_candidate_compensation_prompt_v1.sql",
    name: "candidate_compensation_prompt_v1",
    statements: Object.freeze(["select 559"]),
    version: "20261205093624",
  }),
  Object.freeze({
    filename: "20261205094041_sourcing_compensation_budgets.sql",
    name: "sourcing_compensation_budgets",
    statements: Object.freeze(["select 560"]),
    version: "20261205094041",
  }),
  Object.freeze({
    filename: "20261205094234_autonomous_compensation_review.sql",
    name: "autonomous_compensation_review",
    statements: Object.freeze(["select 561"]),
    version: "20261205094234",
  }),
  Object.freeze({
    filename: "20261205095732_role_compensation_clarifications.sql",
    name: "role_compensation_clarifications",
    statements: Object.freeze(["select 562"]),
    version: "20261205095732",
  }),
  Object.freeze({
    filename: "20261206002915_outreach_conflict_set_admission.sql",
    name: "outreach_conflict_set_admission",
    statements: Object.freeze(["select 563"]),
    version: "20261206002915",
  }),
  Object.freeze({
    filename: "20261209223436_company_register_released_mailboxes.sql",
    name: "company_register_released_mailboxes",
    statements: Object.freeze(["select 564"]),
    version: "20261209223436",
  }),
  Object.freeze({
    filename: "20261210010227_provider_campaign_status_readback.sql",
    name: "provider_campaign_status_readback",
    statements: Object.freeze(["select 565"]),
    version: "20261210010227",
  }),
  Object.freeze({
    filename: "20261210044021_booking_sync_provider_neutral_core.sql",
    name: "booking_sync_provider_neutral_core",
    statements: Object.freeze(["select 566"]),
    version: "20261210044021",
  }),
  Object.freeze({
    filename: "20261210235213_allow_google_calendar_scheduling_links.sql",
    name: "allow_google_calendar_scheduling_links",
    statements: Object.freeze(["select 567"]),
    version: "20261210235213",
  }),
  Object.freeze({
    filename: "20261211000544_booking_task_provider_reason.sql",
    name: "booking_task_provider_reason",
    statements: Object.freeze(["select 568"]),
    version: "20261211000544",
  }),
  Object.freeze({
    filename: "20261211011906_calendly_booking_sync.sql",
    name: "calendly_booking_sync",
    statements: Object.freeze(["select 569"]),
    version: "20261211011906",
  }),
  Object.freeze({
    filename: "20261211021505_calendly_catch_up_repair.sql",
    name: "calendly_catch_up_repair",
    statements: Object.freeze(["select 570"]),
    version: "20261211021505",
  }),
  Object.freeze({
    filename: "20261211021508_calendly_link_ownership.sql",
    name: "calendly_link_ownership",
    statements: Object.freeze(["select 571"]),
    version: "20261211021508",
  }),
  Object.freeze({
    filename: "20261211022300_google_calendar_booking_sync.sql",
    name: "google_calendar_booking_sync",
    statements: Object.freeze(["select 572"]),
    version: "20261211022300",
  }),
  Object.freeze({
    filename: "20261211022400_google_calendar_channel_renewal.sql",
    name: "google_calendar_channel_renewal",
    statements: Object.freeze(["select 573"]),
    version: "20261211022400",
  }),
  Object.freeze({
    filename: "20261212034105_booking_cancellation_follow_up.sql",
    name: "booking_cancellation_follow_up",
    statements: Object.freeze(["select 574"]),
    version: "20261212034105",
  }),
  Object.freeze({
    filename: "20261212183019_store_only_client_channel_slack_messages.sql",
    name: "store_only_client_channel_slack_messages",
    statements: Object.freeze(["select 575"]),
    version: "20261212183019",
  }),
  Object.freeze({
    filename:
      "20261212200129_allow_triage_reply_and_closing_on_inactive_owner.sql",
    name: "allow_triage_reply_and_closing_on_inactive_owner",
    statements: Object.freeze(["select 576"]),
    version: "20261212200129",
  }),
  Object.freeze({
    filename: "20261212201451_update_role_hiring_manager.sql",
    name: "update_role_hiring_manager",
    statements: Object.freeze(["select 577"]),
    version: "20261212201451",
  }),
]);

// Always later than the checked head, so it stays unreviewed as the head moves.
const unreviewedFutureRevision = String(Number(MAX_SCHEMA_REVISION) + 1);

// A rebase can merge this inventory without a conflict and still leave it
// wrong: both sides' entries survive in the right order while an ordinal, a
// version, or a whole entry is stale. The three checks below are the only
// thing that reads the array as a whole, and they hold without a database.

test("numbers every checked migration statement contiguously from one", () => {
  const statements = inventory.flatMap((entry) => entry.statements);

  assert.deepEqual(
    statements,
    Array.from(
      { length: statements.length },
      (_, index) => `select ${index + 1}`,
    ),
  );
});

test("names every checked migration file after its own version", () => {
  for (const entry of inventory) {
    // Pins the version prefix to the filename beside it, so a rename applied
    // to one and not the other fails here rather than at deploy time.
    assert.equal(entry.filename, `${entry.version}_${entry.name}.sql`);
  }
});

test("covers exactly the checked Supabase migration files on disk", () => {
  const onDisk = readdirSync(
    new URL("../../supabase/migrations", import.meta.url),
  ).filter((filename) => filename.endsWith(".sql"));

  // Sorted comparison, so a conflict resolution that keeps one side and drops
  // a migration fails whichever side the missing entry came from.
  assert.deepEqual(
    inventory.map((entry) => entry.filename).sort(),
    onDisk.sort(),
  );
});

test("accepts a pristine hosted project without querying an absent migration ledger", async () => {
  const descriptors = {
    connect: Object.getOwnPropertyDescriptor(Client.prototype, "connect"),
    end: Object.getOwnPropertyDescriptor(Client.prototype, "end"),
    query: Object.getOwnPropertyDescriptor(Client.prototype, "query"),
  };
  const queries: string[] = [];

  Object.defineProperties(Client.prototype, {
    connect: {
      configurable: true,
      value: async () => undefined,
      writable: true,
    },
    end: {
      configurable: true,
      value: async () => undefined,
      writable: true,
    },
    query: {
      configurable: true,
      value: async (sql: string) => {
        queries.push(sql);
        return {
          rows: [
            {
              has_migration_ledger: false,
              has_revision_table: false,
              has_state_function: false,
            },
          ],
        };
      },
      writable: true,
    },
  });

  try {
    await assert.doesNotReject(() =>
      verifyHostedReleaseCompatibility(
        {
          ...config,
          directUrl: config.directUrl.replace(
            "sslmode=require",
            "sslmode=verify-full",
          ),
        },
        inventory,
      ),
    );
    assert.equal(queries.length, 1);
    assert.doesNotMatch(queries[0]!, /from supabase_migrations/u);
  } finally {
    for (const [name, descriptor] of Object.entries(descriptors)) {
      if (descriptor === undefined)
        Reflect.deleteProperty(Client.prototype, name);
      else Object.defineProperty(Client.prototype, name, descriptor);
    }
  }
});

test("accepts the version-2 schema before and after the additive Slack reader rollout", async () => {
  const descriptors = {
    connect: Object.getOwnPropertyDescriptor(Client.prototype, "connect"),
    end: Object.getOwnPropertyDescriptor(Client.prototype, "end"),
    query: Object.getOwnPropertyDescriptor(Client.prototype, "query"),
  };
  const queries: string[] = [];
  let currentRevision = "20261026070456";

  Object.defineProperties(Client.prototype, {
    connect: {
      configurable: true,
      value: async () => undefined,
      writable: true,
    },
    end: {
      configurable: true,
      value: async () => undefined,
      writable: true,
    },
    query: {
      configurable: true,
      value: async (sql: string) => {
        queries.push(sql);
        if (sql.includes("to_regclass")) {
          return {
            rows: [
              {
                has_migration_ledger: true,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        }
        if (sql.includes("private.current_schema_state")) {
          return {
            rows: [
              {
                current_revision: currentRevision,
                minimum_runtime_revision: MINIMUM_RUNTIME_SCHEMA_REVISION,
              },
            ],
          };
        }
        return { rows: [] };
      },
      writable: true,
    },
  });

  try {
    for (const revision of ["20261026070456", MAX_SCHEMA_REVISION]) {
      currentRevision = revision;
      queries.length = 0;
      await assert.doesNotReject(() =>
        verifyHostedReleaseCompatibility(config, inventory),
      );
      assert.deepEqual(
        queries.map((query) => query.trim().replace(/\s+/gu, " ")),
        [
          "select pg_catalog.to_regclass( 'supabase_migrations.schema_migrations' ) is not null as has_migration_ledger, pg_catalog.to_regclass('app.schema_revisions') is not null as has_revision_table, pg_catalog.to_regprocedure('private.current_schema_state()') is not null as has_state_function",
          "begin transaction read only",
          "set local role provena_migrator",
          "select state.current_revision, state.minimum_runtime_revision from private.current_schema_state() as state",
          "commit",
        ],
      );
    }
  } finally {
    for (const [name, descriptor] of Object.entries(descriptors)) {
      if (descriptor === undefined)
        Reflect.deleteProperty(Client.prototype, name);
      else Object.defineProperty(Client.prototype, name, descriptor);
    }
  }
});

test("limits the migrator role to the protected migration-state read", async () => {
  const queries: string[] = [];
  const client = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("supabase_migrations.schema_migrations")) {
        return {
          rows: inventory.map(({ name, statements, version }) => ({
            name,
            statements,
            version,
          })),
        };
      }
      if (sql.includes("from app.schema_revisions")) {
        return {
          rows: inventory.map(({ version }) => ({
            releaseSha: null,
            revision: version,
          })),
        };
      }
      if (sql.includes("private.current_schema_state")) {
        return {
          rows: [
            {
              current_revision: inventory.at(-1)?.version,
              minimum_runtime_revision: MINIMUM_RUNTIME_SCHEMA_REVISION,
            },
          ],
        };
      }
      if (sql === "show server_version_num") {
        return { rows: [{ server_version_num: "170000" }] };
      }
      return { rows: [] };
    },
  } as unknown as Client;

  await assert.doesNotReject(() =>
    verifyHostedMigrationState(client, inventory),
  );
  const normalized = queries.map((query) => query.trim().replace(/\s+/gu, " "));
  const ledgerIndex = normalized.findIndex((query) =>
    query.includes("supabase_migrations.schema_migrations"),
  );
  const revisionIndex = normalized.findIndex((query) =>
    query.includes("from app.schema_revisions"),
  );
  const roleIndex = normalized.indexOf("set local role provena_migrator");
  const stateIndex = normalized.findIndex((query) =>
    query.includes("private.current_schema_state"),
  );
  const versionIndex = normalized.indexOf("show server_version_num");

  assert.equal(
    normalized[0],
    "begin isolation level repeatable read read only",
  );
  assert.ok(ledgerIndex > 0);
  assert.ok(revisionIndex > ledgerIndex);
  assert.ok(versionIndex > revisionIndex);
  assert.ok(roleIndex > versionIndex);
  assert.equal(stateIndex, roleIndex + 1);
  assert.equal(normalized.length - 1, stateIndex + 1);
  assert.equal(normalized.at(-1), "commit");
});

test("refuses historical empty-staging approval for the unreviewed safety-floor target", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let empty: unknown = true;
  let floor = "20260904200000";
  let revision = "20260906070000";
  const queries: string[] = [];
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        queries.push(sql);
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: true,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("from auth.users")) return { rows: [{ empty }] };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              {
                current_revision: revision,
                minimum_runtime_revision: floor,
              },
            ],
          };
        return { rows: [] };
      },
    },
  });
  try {
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory),
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    // An approved build cannot be retargeted to an unreviewed future inventory.
    const futureInventory = inventory.map((migration, index) =>
      index === inventory.length - 1
        ? {
            ...migration,
            filename: `${unreviewedFutureRevision}_${migration.name}.sql`,
            version: unreviewedFutureRevision,
          }
        : migration,
    );
    const beforeFutureTarget = queries.length;
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, futureInventory, true),
    );
    assert.equal(queries.length, beforeFutureTarget);
    revision = unreviewedFutureRevision;
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    // A matching floor on a different hosted head is not the reviewed source.
    revision = "20260906064416";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    floor = "20260907053807";
    revision = "20260907053807";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    floor = "20260908022000";
    revision = "20260908024000";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    // The previously approved main target does not authorize this newer floor.
    revision = "20260916082924";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
    revision = MAX_SCHEMA_REVISION;
    await assert.doesNotReject(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    assert.ok(queries.some((sql) => sql.includes("from app.outbox_events")));
    assert.ok(queries.some((sql) => sql.includes("from app.members")));
    for (const nonEmpty of [false, null, "true", 1]) {
      empty = nonEmpty;
      await assert.rejects(() =>
        verifyHostedReleaseCompatibility(config, inventory, true),
      );
    }
    empty = true;
    floor = "20260904190000";
    revision = "20260906070000";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
    revision = MAX_SCHEMA_REVISION;
    await assert.doesNotReject(() =>
      verifyHostedReleaseCompatibility(config, inventory, true),
    );
    const count = queries.length;
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(
        { ...config, environment: "production" },
        inventory,
        true,
      ),
    );
    assert.equal(queries.length, count);
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("refuses historical staging bridges for the unreviewed safety-floor target", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let floor = "20260904200000";
  let revision = "20260906070000";
  let queriedForEmptiness = false;
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: true,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("from auth.users")) {
          queriedForEmptiness = true;
          return { rows: [{ empty: false }] };
        }
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              {
                current_revision: revision,
                minimum_runtime_revision: floor,
              },
            ],
          };
        return { rows: [] };
      },
    },
  });
  try {
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    assert.equal(queriedForEmptiness, false);
    const futureInventory = inventory.map((migration, index) =>
      index === inventory.length - 1
        ? {
            ...migration,
            filename: `${unreviewedFutureRevision}_${migration.name}.sql`,
            version: unreviewedFutureRevision,
          }
        : migration,
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, futureInventory, false, true),
    );
    revision = unreviewedFutureRevision;
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );

    revision = "20260906064416";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    revision = "20260907020840";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    revision = "20260907085155";
    floor = "20260907053807";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    // The new safety floor cannot reuse the historical bridge. Only an already
    // matching head/floor follows the ordinary compatibility path.
    revision = "20260908024000";
    floor = "20260908022000";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    revision = "20260916082924";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    revision = MAX_SCHEMA_REVISION;
    floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
    await assert.doesNotReject(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    revision = "20260906070000";
    floor = "20260904190000";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    floor = "20260904200000";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(
        { ...config, environment: "production" },
        inventory,
        false,
        true,
      ),
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true, true),
    );
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("retired scoped staging bridge and prior-floor normal staging stay closed", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20260914020000";
  let floor = "20260908022000";
  let foundationPresent = true;
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        assert.doesNotMatch(sql, /from auth[.]users/u);
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: foundationPresent,
                has_revision_table: foundationPresent,
                has_state_function: foundationPresent,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              {
                current_revision: revision,
                minimum_runtime_revision: floor,
              },
            ],
          };
        return { rows: [] };
      },
    },
  });
  try {
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory),
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true),
    );
    // The maintenance bridge was pinned to the prior checked head. The new
    // contract floor also prevents ordinary provisioning from a prior floor.
    for (const [nextRevision, nextFloor] of [
      ["20260924060000", "20260923073824"],
      ["20260925120000", "20260925120000"],
      ["20260926120000", "20260926120000"],
      ["20260927120000", "20260927120000"],
      ["20260927130000", "20260927130000"],
      ["20260927140000", "20260927140000"],
      ["20260928000000", "20260928000000"],
      ["20260928010000", "20260928010000"],
      ["20260929000000", "20260929000000"],
      ["20260930000000", "20260930000000"],
      ["20260930010000", "20260930010000"],
      ["20260930020000", "20260930020000"],
      ["20261001000000", "20261001000000"],
      ["20261001010000", "20261001010000"],
      ["20261001020000", "20261001020000"],
    ]) {
      revision = nextRevision!;
      floor = nextFloor!;
      await assert.rejects(() =>
        verifyHostedReleaseCompatibility(config, inventory, false, false, true),
      );
    }
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory),
    );
    revision = MAX_SCHEMA_REVISION;
    floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
    await assert.doesNotReject(() =>
      verifyHostedReleaseCompatibility(config, inventory),
    );
    foundationPresent = false;
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, false, true),
    );
    foundationPresent = true;
    revision = "20260924060000";
    floor = "20260923073824";
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(
        { ...config, environment: "production" },
        inventory,
        false,
        false,
        true,
      ),
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, false, true, true),
    );
    await assert.rejects(() =>
      verifyHostedReleaseCompatibility(config, inventory, true, false, true),
    );
    for (const [invalidRevision, invalidFloor] of [
      ["20260914020000", "20260908022000"],
      ["20260924060000", "20260924060000"],
      ["20260925120000", "20260923073824"],
      ["20260927140000", "20260927130000"],
      ["20260930020000", "20260930010000"],
      ["20261001020000", "20261001010000"],
    ]) {
      revision = invalidRevision!;
      floor = invalidFloor!;
      await assert.rejects(() =>
        verifyHostedReleaseCompatibility(config, inventory, false, false, true),
      );
    }
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

// A historical maintenance selector cannot admit a later additive target.
test("retired staging bridge rejects every prior reviewed boundary", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20261001030000";
  let floor = "20261001020000";
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: true,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              {
                current_revision: revision,
                minimum_runtime_revision: floor,
              },
            ],
          };
        return { rows: [] };
      },
    },
  });
  try {
    await assert.rejects(verifyHostedReleaseCompatibility(config, inventory));
    for (const [head, minimum] of [
      ["20261001030000", "20261001020000"],
      ["20261002020000", "20261001020000"],
      ["20261002030000", "20261001020000"],
      ["20261002040000", "20261002040000"],
      ["20261002050000", "20261002040000"],
      ["20261002060000", "20261002040000"],
      ["20261002070000", "20261002070000"],
      ["20261002080000", "20261002070000"],
      ["20261002090000", "20261002070000"],
      ["20261003000000", "20261003000000"],
      ["20261003010000", "20261003010000"],
      ["20261004000000", "20261004000000"],
      ["20261004050000", "20261004050000"],
      ["20261005000000", "20261005000000"],
      ["20261005010000", "20261005010000"],
      ["20261005020000", "20261005020000"],
      ["20261005030000", "20261005030000"],
      ["20261006000000", "20261006000000"],
      ["20261007000000", "20261007000000"],
      ["20261008000000", "20261008000000"],
      ["20261008010000", "20261008010000"],
      ["20261009000000", "20261009000000"],
      ["20261010000000", "20261010000000"],
      ["20261012063651", "20261010000000"],
      ["20261012150000", "20261012150000"],
      ["20261012150100", "20261012150000"],
      ["20261012150200", "20261012150000"],
      ["20261012150300", "20261012150000"],
      ["20261012150400", "20261012150000"],
      ["20261012150500", "20261012150000"],
      ["20261012150600", "20261012150000"],
      ["20261012150700", "20261012150000"],
      ["20261012150800", "20261012150000"],
      ["20261012150900", "20261012150000"],
      ["20261012151000", "20261012150000"],
      ["20261012204026", "20261012150000"],
      ["20261012204221", "20261012204221"],
      ["20261012220000", "20261012204221"],
      ["20261012231252", "20261012204221"],
      ["20261013070000", "20261012204221"],
      ["20261013071000", "20261012204221"],
      ["20261013194934", "20261013194934"],
      ["20261013221711", "20261013194934"],
      ["20261013221715", "20261013221715"],
      ["20261014175208", "20261013221715"],
      ["20261014222656", "20261014222656"],
      ["20261015033448", "20261014222656"],
      ["20261015034200", "20261014222656"],
      ["20261015034938", "20261014222656"],
      ["20261015035609", "20261014222656"],
      ["20261015231424", "20261014222656"],
      ["20261016054857", "20261014222656"],
      ["20261017021311", "20261014222656"],
      ["20261019032012", "20261019032012"],
      ["20261019035514", "20261019035514"],
      ["20261019064524", "20261019064524"],
      ["20261019162524", "20261019064524"],
      ["20261019172537", "20261019064524"],
      ["20261020042521", "20261019064524"],
      ["20261020142140", "20261019064524"],
      ["20261020145703", "20261019064524"],
      ["20261020164250", "20261019064524"],
      ["20261020164441", "20261019064524"],
      ["20261020164531", "20261019064524"],
      ["20261020221139", "20261019064524"],
      ["20261021003621", "20261019064524"],
      ["20261021003749", "20261021003749"],
      ["20261021003753", "20261021003753"],
      ["20261021042027", "20261021003753"],
      ["20261021042258", "20261021042258"],
    ]) {
      revision = head!;
      floor = minimum!;
      await assert.rejects(
        verifyHostedReleaseCompatibility(
          config,
          inventory,
          false,
          false,
          false,
          true,
        ),
      );
    }
    for (const [head, minimum] of [
      ["20261001020000", "20261001020000"],
      ["20261002030000", "20261002040000"],
      ["20261002070000", "20261002040000"],
      ["20261003000000", "20261002070000"],
      ["20261004000000", "20261003010000"],
      ["20261005000000", "20261004050000"],
      ["20261005010000", "20261005000000"],
      ["20261005020000", "20261005010000"],
      ["20261005030000", "20261005020000"],
      ["20261006000000", "20261005030000"],
      ["20261007000000", "20261006000000"],
      ["20261008000000", "20261007000000"],
      ["20261008010000", "20261008000000"],
      ["20261009000000", "20261008010000"],
      ["20261010000000", "20261009000000"],
      ["20261012150000", "20261010000000"],
      ["20261012150100", "20261009000000"],
      ["20261012150200", "20261009000000"],
      ["20261012150300", "20261009000000"],
      ["20261012150400", "20261009000000"],
      ["20261012150500", "20261009000000"],
      ["20261012150600", "20261009000000"],
      ["20261012150700", "20261009000000"],
      ["20261012150800", "20261009000000"],
      ["20261012150900", "20261009000000"],
      ["20261012151000", "20261009000000"],
      ["20261012231252", "20261009000000"],
      ["20261013070000", "20261009000000"],
      ["20261013071000", "20261009000000"],
    ]) {
      revision = head!;
      floor = minimum!;
      await assert.rejects(
        verifyHostedReleaseCompatibility(
          config,
          inventory,
          false,
          false,
          false,
          true,
        ),
      );
    }
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        { ...config, environment: "production" },
        inventory,
        false,
        false,
        false,
        true,
      ),
    );
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        config,
        inventory,
        false,
        false,
        true,
        true,
      ),
    );
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("staging exception previews cannot mutate and production cannot select them", async () => {
  const calls: string[] = [];
  const dependencies = {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      assert.fail("preview must not provision");
    },
    readInventory: async () => inventory,
    runSupabase: (arguments_: readonly string[]) => {
      calls.push(arguments_.join(" "));
      assert.equal(arguments_[0], "projects");
      return { status: 0, stdout: projectOutput() };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async (
      received: HostedDatabaseProvisioningConfig,
      receivedInventory: readonly MigrationFile[],
      emptyStagingUpgrade?: boolean,
      stagingContractBridge?: boolean,
      scopedSendingContractBridge?: boolean,
    ) => {
      assert.equal(received, config);
      assert.equal(receivedInventory, inventory);
      assert.equal(
        [
          emptyStagingUpgrade,
          stagingContractBridge,
          scopedSendingContractBridge,
        ].filter(Boolean).length,
        1,
      );
    },
    waitForSsl: async () => {
      assert.fail("preview must not alter SSL");
    },
  };
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "--verify-empty-staging-upgrade"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["projects list --output json"]);
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "--verify-staging-contract-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, [
    "projects list --output json",
    "projects list --output json",
  ]);
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "--verify-scoped-sending-contract-bridge"],
      dependencies,
    ),
    0,
  );
  for (const flag of [
    "--verify-empty-staging-upgrade",
    "--apply-empty-staging-upgrade",
    "--verify-staging-contract-bridge",
    "--apply-staging-contract-bridge",
    "--verify-scoped-sending-contract-bridge",
    "--apply-scoped-sending-contract-bridge",
  ]) {
    assert.equal(
      await runHostedDatabaseProvisioningCli(
        ["production", flag],
        dependencies,
      ),
      2,
    );
  }
  assert.deepEqual(calls, [
    "projects list --output json",
    "projects list --output json",
    "projects list --output json",
  ]);
});

test("runs the complete hosted staging provisioning sequence", async () => {
  const calls: Array<{
    readonly arguments: readonly string[];
    readonly capture: boolean;
  }> = [];
  const messages: string[] = [];
  const pollTimeouts: number[] = [];
  let provisioned = false;
  let preflighted = false;
  let sslReads = 0;
  let sslWaits = 0;
  let time = 0;

  const exitCode = await runHostedDatabaseProvisioningCli(["staging"], {
    loadConfig: () => config,
    nowMilliseconds: () => time,
    provisionAndVerify: async (received, receivedInventory) => {
      assert.equal(received, config);
      assert.equal(receivedInventory, inventory);
      provisioned = true;
    },
    readInventory: async () => inventory,
    runSupabase: (arguments_, capture, timeoutMilliseconds) => {
      calls.push({ arguments: [...arguments_], capture });
      if (timeoutMilliseconds !== undefined) {
        pollTimeouts.push(timeoutMilliseconds);
      }
      if (arguments_[0] === "projects") {
        return { status: 0, stdout: projectOutput() };
      }
      if (arguments_[1] === "get") {
        sslReads += 1;
        return {
          status: 0,
          stdout:
            sslReads === 1
              ? JSON.stringify({
                  appliedSuccessfully: true,
                  currentConfig: { database: false },
                })
              : sslReads === 2
                ? JSON.stringify({
                    appliedSuccessfully: false,
                    currentConfig: { database: true },
                  })
                : sslOutput,
        };
      }
      return { status: 0 };
    },
    stderr: (message) => messages.push(message),
    stdout: (message) => messages.push(message),
    verifyReleaseCompatibility: async (received, receivedInventory) => {
      assert.equal(received, config);
      assert.equal(receivedInventory, inventory);
      preflighted = true;
    },
    waitForSsl: async (milliseconds) => {
      sslWaits += 1;
      time += milliseconds;
    },
  });

  assert.equal(exitCode, 0);
  assert.equal(preflighted, true);
  assert.equal(provisioned, true);
  assert.deepEqual(calls, [
    {
      arguments: ["projects", "list", "--output", "json"],
      capture: true,
    },
    {
      arguments: [
        "ssl-enforcement",
        "get",
        "--project-ref",
        projectRef,
        "--output",
        "json",
        "--experimental",
      ],
      capture: true,
    },
    {
      arguments: [
        "ssl-enforcement",
        "update",
        "--project-ref",
        projectRef,
        "--enable-db-ssl-enforcement",
        "--experimental",
        "--yes",
      ],
      capture: false,
    },
    {
      arguments: [
        "ssl-enforcement",
        "get",
        "--project-ref",
        projectRef,
        "--output",
        "json",
        "--experimental",
      ],
      capture: true,
    },
    {
      arguments: [
        "ssl-enforcement",
        "get",
        "--project-ref",
        projectRef,
        "--output",
        "json",
        "--experimental",
      ],
      capture: true,
    },
    {
      arguments: [
        "db",
        "push",
        "--db-url",
        directUrl,
        "--skip-vault",
        "--yes",
        "--dry-run",
      ],
      capture: false,
    },
    {
      arguments: ["db", "push", "--db-url", directUrl, "--skip-vault", "--yes"],
      capture: false,
    },
  ]);
  assert.equal(sslWaits, 1);
  assert.deepEqual(pollTimeouts, [10_000, 10_000]);
  assert.deepEqual(messages, ["Hosted staging database provisioning passed."]);
  assert.equal(
    calls.some(({ arguments: values }) =>
      values.some((value) =>
        ["config", "--include-roles", "--include-seed"].includes(value),
      ),
    ),
    false,
  );
});

test("accepts both hosted targets and rejects invalid CLI shapes", async () => {
  let calls = 0;
  const loadedEnvironments: HostedEnvironment[] = [];
  const messages: string[] = [];
  const dependencies = {
    loadConfig: (environment: HostedEnvironment) => {
      loadedEnvironments.push(environment);
      return { ...config, environment };
    },
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => undefined,
    readInventory: async () => inventory,
    runSupabase: (arguments_: readonly string[]) => {
      calls += 1;
      return arguments_[0] === "projects"
        ? { status: 0, stdout: projectOutput() }
        : arguments_[1] === "get"
          ? { status: 0, stdout: sslOutput }
          : { status: 0 };
    },
    stderr: (message: string) => messages.push(message),
    stdout: (message: string) => messages.push(message),
    verifyReleaseCompatibility: async () => undefined,
    waitForSsl: async () => undefined,
  };

  assert.equal(
    await runHostedDatabaseProvisioningCli(["--", "staging"], dependencies),
    0,
  );
  assert.equal(calls, 4);
  assert.equal(
    await runHostedDatabaseProvisioningCli(["production"], dependencies),
    0,
  );
  assert.equal(calls, 8);
  assert.deepEqual(loadedEnvironments, ["staging", "production"]);
  assert.deepEqual(messages.slice(0, 2), [
    "Hosted staging database provisioning passed.",
    "Hosted production database provisioning passed.",
  ]);

  assert.equal(await runHostedDatabaseProvisioningCli([], dependencies), 2);
  assert.equal(
    await runHostedDatabaseProvisioningCli(["development"], dependencies),
    2,
  );
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "unexpected"],
      dependencies,
    ),
    2,
  );
  assert.equal(calls, 8);
  assert.deepEqual(loadedEnvironments, ["staging", "production"]);
  assert.deepEqual(messages.slice(2), [
    ...Array(3).fill(
      "Usage: pnpm db:hosted:provision -- <staging|production> [--verify-empty-staging-upgrade|--apply-empty-staging-upgrade|--verify-staging-contract-bridge|--apply-staging-contract-bridge|--verify-scoped-sending-contract-bridge|--apply-scoped-sending-contract-bridge|--verify-slack-contract-bridge|--apply-slack-contract-bridge|--verify-sourcing-contract-bridge|--apply-sourcing-contract-bridge|--verify-review-contract-bridge|--apply-review-contract-bridge|--verify-outreach-contract-bridge|--apply-outreach-contract-bridge|--verify-linkedin-staging-bridge|--apply-linkedin-staging-bridge|--verify-linkedin-production-bridge|--apply-linkedin-production-bridge|--verify-runtime-contract-bridge|--apply-runtime-contract-bridge]",
    ),
  ]);
});

test("stops before contacting Supabase when config resolves another target", async () => {
  let calls = 0;
  const messages: string[] = [];
  const exitCode = await runHostedDatabaseProvisioningCli(["production"], {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => undefined,
    readInventory: async () => inventory,
    runSupabase: () => {
      calls += 1;
      return { status: 0 };
    },
    stderr: (message) => messages.push(message),
    stdout: () => undefined,
    verifyReleaseCompatibility: async () => undefined,
    waitForSsl: async () => undefined,
  });

  assert.equal(exitCode, 1);
  assert.equal(calls, 0);
  assert.deepEqual(messages, [
    "Hosted production database provisioning failed.",
  ]);
});

test("stops before mutation when the hosted target is not exact", async () => {
  let calls = 0;
  let provisioned = false;
  const exitCode = await runHostedDatabaseProvisioningCli(["staging"], {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      provisioned = true;
    },
    readInventory: async () => inventory,
    runSupabase: () => {
      calls += 1;
      return { status: 0, stdout: projectOutput({ region: "us-west-2" }) };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async () => undefined,
    waitForSsl: async () => undefined,
  });

  assert.equal(exitCode, 1);
  assert.equal(calls, 1);
  assert.equal(provisioned, false);
});

test("stops before contacting Supabase when migration inputs are unavailable", async () => {
  let calls = 0;
  const exitCode = await runHostedDatabaseProvisioningCli(["staging"], {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => undefined,
    readInventory: () => Promise.reject(new Error("uncommitted")),
    runSupabase: () => {
      calls += 1;
      return { status: 0 };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async () => undefined,
    waitForSsl: async () => undefined,
  });

  assert.equal(exitCode, 1);
  assert.equal(calls, 0);
});

test("rejects an incompatible hosted schema before any mutable command", async () => {
  const calls: string[][] = [];
  let provisioned = false;
  const exitCode = await runHostedDatabaseProvisioningCli(["staging"], {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      provisioned = true;
    },
    readInventory: async () => inventory,
    runSupabase: (arguments_) => {
      calls.push([...arguments_]);
      return { status: 0, stdout: projectOutput() };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async () => {
      throw new Error("incompatible");
    },
    waitForSsl: async () => undefined,
  });

  assert.equal(exitCode, 1);
  assert.deepEqual(calls, [["projects", "list", "--output", "json"]]);
  assert.equal(provisioned, false);
});

test("stops when TLS enforcement cannot be proved", async () => {
  let calls = 0;
  let provisioned = false;
  let waits = 0;
  let time = 0;
  const exitCode = await runHostedDatabaseProvisioningCli(["staging"], {
    loadConfig: () => config,
    nowMilliseconds: () => time,
    provisionAndVerify: async () => {
      provisioned = true;
    },
    readInventory: async () => inventory,
    runSupabase: (arguments_) => {
      calls += 1;
      if (arguments_[0] === "projects") {
        return { status: 0, stdout: projectOutput() };
      }
      if (arguments_[1] === "get") {
        return {
          status: 0,
          stdout: JSON.stringify({
            appliedSuccessfully: true,
            currentConfig: { database: false },
          }),
        };
      }
      return { status: 0 };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async () => undefined,
    waitForSsl: async (milliseconds) => {
      waits += 1;
      time += milliseconds;
    },
  });

  assert.equal(exitCode, 1);
  assert.equal(calls, 63);
  assert.equal(waits, 60);
  assert.equal(provisioned, false);
});

test("stops when migration or runtime verification fails", async () => {
  for (const failurePoint of ["dry-run", "apply", "runtime"] as const) {
    let migrationCalls = 0;
    let provisioned = false;
    const environment = "staging";
    const exitCode = await runHostedDatabaseProvisioningCli([environment], {
      loadConfig: () => ({ ...config, environment }),
      nowMilliseconds: () => 0,
      provisionAndVerify: async () => {
        provisioned = true;
        if (failurePoint === "runtime") throw new Error("unavailable");
      },
      readInventory: async () => inventory,
      runSupabase: (arguments_) => {
        if (arguments_[0] === "projects") {
          return { status: 0, stdout: projectOutput() };
        }
        if (arguments_[1] === "get") {
          return { status: 0, stdout: sslOutput };
        }
        if (arguments_[0] === "db") {
          migrationCalls += 1;
          if (failurePoint === "dry-run" && migrationCalls === 1) {
            return { status: 1 };
          }
          if (failurePoint === "apply" && migrationCalls === 2) {
            return { status: 1 };
          }
        }
        return { status: 0 };
      },
      stderr: () => undefined,
      stdout: () => undefined,
      verifyReleaseCompatibility: async () => undefined,
      waitForSsl: async () => undefined,
    });

    assert.equal(exitCode, 1);
    assert.equal(provisioned, failurePoint === "runtime");
    assert.equal(migrationCalls, failurePoint === "dry-run" ? 1 : 2);
  }
});

test("validates project and SSL management responses", () => {
  verifyHostedProject(projectOutput(), config);
  verifySslEnforcement(sslOutput);
  assert.equal(sslEnforcementIsEnabled(sslOutput), true);

  for (const output of [
    projectOutput({ organization_id: "zzzzzzzzzzzzzzzzzzzz" }),
    projectOutput({ status: "PAUSED" }),
    projectOutput({ database: { postgres_engine: "16" } }),
    "{}",
  ]) {
    assert.throws(() => verifyHostedProject(output, config));
  }
  for (const output of [
    JSON.stringify({
      appliedSuccessfully: false,
      currentConfig: { database: true },
    }),
    JSON.stringify({
      appliedSuccessfully: true,
      currentConfig: { database: false },
    }),
    "[]",
  ]) {
    assert.throws(() => verifySslEnforcement(output));
  }
});

test("builds only the selected hosted runtime login slot", () => {
  const blue = hostedRuntimeProvisioningSql("blue");
  const green = hostedRuntimeProvisioningSql("green");

  assert.match(blue, /provena_web_login_blue/u);
  assert.match(blue, /provena_worker_login_blue/u);
  assert.doesNotMatch(blue, /login_green|provena_backup_login/u);
  assert.match(green, /provena_web_login_green/u);
  assert.match(green, /provena_worker_login_green/u);
  assert.doesNotMatch(green, /login_blue|provena_backup_login/u);
});

test("mutates a hosted password only for a new or retired rotation slot", () => {
  const sql = hostedRuntimeProvisioningSql("blue");

  assert.match(
    sql,
    /if not exists \([\s\S]*create role %I with login[^\n]*password %L[\s\S]*elsif exists \([\s\S]*not role_row[.]rolcanlogin[\s\S]*alter role %I with login[^\n]*password %L[\s\S]*else[\s\S]*alter role %I with login[\s\S]*end if/u,
  );
  assert.equal(sql.match(/password %L/gu)?.length, 2);
  assert.doesNotMatch(
    sql,
    /else[\s\S]*alter role %I with login[^\n]*password/u,
  );
});

test("retries one stale hosted pooler credential rejection", async () => {
  const calls: string[] = [];
  const initial = {
    connect: async () => {
      calls.push("initial connect");
      throw Object.assign(new Error("stale credential"), { code: "28P01" });
    },
    end: async () => {
      calls.push("initial end");
    },
  };
  const refreshed = {
    connect: async () => {
      calls.push("refreshed connect");
    },
    end: async () => {
      calls.push("refreshed end");
    },
  };

  assert.equal(await connectHostedRuntime(initial, () => refreshed), refreshed);
  assert.deepEqual(calls, [
    "initial connect",
    "initial end",
    "refreshed connect",
  ]);
});

test("keeps a successful hosted runtime connection without retrying", async () => {
  let retried = false;
  const initial = {
    connect: async () => undefined,
    end: async () => undefined,
  };

  assert.equal(
    await connectHostedRuntime(initial, () => {
      retried = true;
      return initial;
    }),
    initial,
  );
  assert.equal(retried, false);
});

test("does not retry another hosted runtime connection failure", async () => {
  let retried = false;
  const initial = {
    connect: async () => {
      throw Object.assign(new Error("unavailable"), { code: "08006" });
    },
    end: async () => undefined,
  };

  await assert.rejects(() =>
    connectHostedRuntime(initial, () => {
      retried = true;
      return initial;
    }),
  );
  assert.equal(retried, false);
});

test("fails after one refreshed hosted credential rejection", async () => {
  let attempts = 0;
  let closed = 0;
  const connection = () => ({
    connect: async () => {
      attempts += 1;
      throw Object.assign(new Error("rejected"), { code: "28P01" });
    },
    end: async () => {
      closed += 1;
    },
  });

  await assert.rejects(() => connectHostedRuntime(connection(), connection));
  assert.equal(attempts, 2);
  assert.equal(closed, 2);
});

test("retired production Sourcing bridge stays closed once the head moves past its pinned target", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20261007000000";
  let floor = revision;
  let ledger = true;
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: ledger,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              { current_revision: revision, minimum_runtime_revision: floor },
            ],
          };
        return { rows: [] };
      },
    },
  });
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const verify = (target = production) =>
    verifyHostedReleaseCompatibility(
      target,
      inventory,
      false,
      false,
      false,
      false,
      true,
    );
  try {
    await assert.rejects(
      verifyHostedReleaseCompatibility(production, inventory),
    );
    // The bridge was pinned to the October 8 release it was reviewed for. Once
    // the checked head moves past that release, every boundary it once
    // admitted, including the target itself, is refused.
    for (const target of [
      "20261007000000",
      "20261008000000",
      "20261008010000",
      MAX_SCHEMA_REVISION,
    ]) {
      revision = floor = target;
      await assert.rejects(verify());
    }
    for (const [head, minimum] of [
      ["20261004050000", "20261004050000"],
      ["20261008000000", "20261007000000"],
      ["20261008010000", "20261008000000"],
    ]) {
      revision = head!;
      floor = minimum!;
      await assert.rejects(verify());
    }
    revision = floor = "20261007000000";
    await assert.rejects(verify({ ...production, projectRef: projectRef }));
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        config,
        inventory,
        false,
        false,
        false,
        false,
        true,
      ),
    );
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        production,
        inventory,
        false,
        false,
        false,
        true,
        true,
      ),
    );
    ledger = false;
    await assert.rejects(verify());
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("production Sourcing preview reads project and compatibility without changing SSL or schema", async () => {
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const calls: string[] = [];
  const dependencies = {
    loadConfig: () => production,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      assert.fail("preview must not provision");
    },
    readInventory: async () => inventory,
    runSupabase: (args: readonly string[]) => {
      calls.push(args.join(" "));
      assert.equal(args[0], "projects");
      return {
        status: 0,
        stdout: projectOutput({ id: production.projectRef }),
      };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async (
      _config: HostedDatabaseProvisioningConfig,
      _inventory: readonly MigrationFile[],
      ...flags: (boolean | undefined)[]
    ) => {
      assert.deepEqual(flags, [
        false,
        false,
        false,
        false,
        true,
        false,
        false,
        false,
        false,
      ]);
    },
    waitForSsl: async () => {
      assert.fail("preview must not change SSL");
    },
  };
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--verify-sourcing-contract-bridge"],
      dependencies,
    ),
    0,
  );
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--verify-review-contract-bridge"],
      {
        ...dependencies,
        verifyReleaseCompatibility: async (_config, _inventory, ...flags) => {
          assert.deepEqual(flags, [
            false,
            false,
            false,
            false,
            false,
            true,
            false,
            false,
            false,
          ]);
        },
      },
    ),
    0,
  );
  for (const mode of [
    "--verify-sourcing-contract-bridge",
    "--apply-sourcing-contract-bridge",
    "--verify-review-contract-bridge",
    "--apply-review-contract-bridge",
  ])
    assert.equal(
      await runHostedDatabaseProvisioningCli(["staging", mode], dependencies),
      2,
    );
  assert.deepEqual(calls, [
    "projects list --output json",
    "projects list --output json",
  ]);
});

test("retired production submission bridge stays closed once the head moves past its pinned target", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20261008010000";
  let floor = revision;
  let ledger = true;
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: ledger,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              { current_revision: revision, minimum_runtime_revision: floor },
            ],
          };
        return { rows: [] };
      },
    },
  });
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const verify = (
    target: HostedDatabaseProvisioningConfig = production,
    migrations = inventory,
  ) =>
    verifyHostedReleaseCompatibility(
      target,
      migrations,
      false,
      false,
      false,
      false,
      false,
      true,
    );
  try {
    await assert.rejects(
      verifyHostedReleaseCompatibility(production, inventory),
    );
    // Older maintenance transitions cannot select the new production bridge.
    for (const target of ["20261010000000", "20261012204221"]) {
      revision = floor = target;
      await assert.rejects(verify());
    }
    // The bridge was pinned to the October 14 submission release it was
    // reviewed for. Once the checked head moves past that release, every
    // boundary it once admitted, including the current head, is refused.
    for (const [head, minimum] of [
      ["20261012231252", "20261012204221"],
      ["20261013194934", "20261013194934"],
      ["20261013221715", "20261013221715"],
      ["20261014222656", "20261014222656"],
      [MAX_SCHEMA_REVISION, MAX_SCHEMA_REVISION],
    ]) {
      revision = head!;
      floor = minimum!;
      await assert.rejects(verify());
    }
    for (const target of ["20261008010000", "20261009000000"]) {
      revision = floor = target;
      await assert.rejects(verify());
    }
    for (const [head, minimum] of [
      ["20261008000000", "20261008000000"],
      ["20261009000000", "20261008010000"],
      ["20261010000000", "20261009000000"],
      ["20261012150101", "20261012150000"],
    ]) {
      revision = head!;
      floor = minimum!;
      await assert.rejects(verify());
    }
    revision = floor = "20261008010000";
    await assert.rejects(verify({ ...production, projectRef }));
    await assert.rejects(
      verify({ ...production, environment: "staging" as const }),
    );
    await assert.rejects(
      verify(
        production,
        inventory.filter(({ version }) => version !== MAX_SCHEMA_REVISION),
      ),
    );
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        production,
        inventory,
        false,
        false,
        false,
        false,
        true,
        true,
      ),
    );
    ledger = false;
    await assert.rejects(verify());
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("client-mailbox maintenance admits all reviewed intermediate boundaries", () => {
  const target = "20261127071815";
  const floor = "20261117030958";
  const sourceFloor = "20261101021046";
  const stagingSource = "20261116181739";
  const floors = new Map([
    ["20261117024934", "20261117024934"],
    ["20261117024942", "20261117024942"],
    ["20261117024949", "20261117024949"],
    ["20261117024959", "20261117024959"],
    ["20261117030944", "20261117024959"],
    ["20261117030957", "20261117030957"],
  ]);
  for (const { version } of inventory.filter(
    ({ version }) => version >= "20261116101100",
  )) {
    const minimum =
      floors.get(version) ?? (version < "20261117024934" ? sourceFloor : floor);
    for (const environment of ["staging", "production"] as const) {
      const reviewed =
        version <= target &&
        (environment === "production" || version >= stagingSource);
      assert.equal(
        isReviewedClientMailboxContractBridge(
          environment,
          version,
          minimum,
          target,
          floor,
        ),
        reviewed,
        version,
      );
      assert.equal(
        isReviewedClientMailboxContractBridge(
          environment,
          version,
          "20261030202059",
          target,
          floor,
        ),
        false,
      );
      assert.equal(
        isReviewedClientMailboxContractBridge(
          environment,
          version,
          minimum,
          unreviewedFutureRevision,
          floor,
        ),
        false,
      );
      assert.equal(
        isReviewedClientMailboxContractBridge(
          environment,
          version,
          minimum,
          target,
          sourceFloor,
        ),
        false,
      );
    }
  }
  assert.equal(
    isReviewedClientMailboxContractBridge(
      "production",
      "20261030235629",
      "20261030202059",
      target,
      floor,
    ),
    false,
  );
});

test("retires both LinkedIn bridges past their reviewed target and keeps older bridges closed", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20261030235629";
  let floor = "20261030202059";
  let ledger = true;
  let stateFunction = true;
  const statements: string[] = [];
  Object.defineProperties(Client.prototype, {
    connect: { configurable: true, value: async () => undefined },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: ledger,
                has_revision_table: true,
                has_state_function: stateFunction,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              { current_revision: revision, minimum_runtime_revision: floor },
            ],
          };
        return { rows: [] };
      },
    },
  });
  const staging = { ...config, projectRef: "awlmdhtbmdygijyshhyp" };
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const verifyProduction = (
    target: HostedDatabaseProvisioningConfig = production,
    migrations = inventory,
  ) =>
    verifyHostedReleaseCompatibility(
      target,
      migrations,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    );
  const verifyStaging = (target: HostedDatabaseProvisioningConfig = staging) =>
    verifyHostedReleaseCompatibility(
      target,
      inventory,
      false,
      false,
      false,
      true,
    );
  const verifyLinkedInStaging = (
    target: HostedDatabaseProvisioningConfig = staging,
  ) =>
    verifyHostedReleaseCompatibility(
      target,
      inventory,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    );
  const verifyLinkedInProduction = (
    target: HostedDatabaseProvisioningConfig = production,
  ) =>
    verifyHostedReleaseCompatibility(
      target,
      inventory,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    );
  try {
    assert.equal(MAX_SCHEMA_REVISION, "20261212201451");
    assert.equal(MINIMUM_RUNTIME_SCHEMA_REVISION, "20261130133859");
    // Without a bridge the hosted floor must already equal the checked floor.
    await assert.rejects(
      verifyHostedReleaseCompatibility(production, inventory),
    );
    for (const [head, minimum] of [
      ["20261030235629", "20261030202059"],
      ["20261031000100", "20261030202059"],
      ["20261031000200", "20261030202059"],
      ["20261031000300", "20261031000300"],
      ["20261031000400", "20261031000300"],
      ["20261031000500", "20261031000300"],
      ["20261031085646", "20261031000300"],
      ["20261031090000", "20261031000300"],
      ["20261101021039", "20261031000300"],
      ["20261101021043", "20261031000300"],
    ] as const) {
      revision = head;
      floor = minimum;
      await assert.rejects(verifyProduction());
      await assert.rejects(verifyStaging());
    }
    revision = "20261116101100";
    floor = "20261101021046";
    await assert.rejects(verifyProduction());
    await assert.rejects(verifyProduction(staging));
    revision = "20261116181739";
    await assert.rejects(verifyProduction(staging));
    revision = MAX_SCHEMA_REVISION;
    floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
    await assert.rejects(verifyProduction(staging));
    await assert.rejects(verifyProduction());
    await verifyHostedReleaseCompatibility(production, inventory);
    await assert.rejects(verifyLinkedInStaging(production));
    await assert.rejects(verifyLinkedInStaging({ ...staging, projectRef }));
    for (const [head, minimum] of [
      ["20261127080900", "20261117030958"],
      ["20261127081000", "20261117030958"],
      ["20261127081100", "20261117030958"],
      ["20261127081200", "20261117030958"],
      ["20261127081300", "20261127081300"],
      ["20261127081400", "20261127081300"],
      ["20261127081500", "20261127081500"],
      ["20261127081600", "20261127081500"],
      ["20261127081700", "20261127081500"],
      [MAX_SCHEMA_REVISION, MINIMUM_RUNTIME_SCHEMA_REVISION],
    ] as const) {
      revision = head;
      floor = minimum;
      // Both bridges were reviewed only for schema head 20261129093717.
      await assert.rejects(verifyLinkedInStaging());
      await assert.rejects(verifyLinkedInProduction());
      floor = "20261117094324";
      await assert.rejects(verifyLinkedInStaging());
      await assert.rejects(verifyLinkedInProduction());
    }
    // The production bridge is pinned to the production project and refuses
    // staging, another project, and any bridge flag combined with it.
    revision = "20261127080900";
    floor = "20261117030958";
    await assert.rejects(verifyLinkedInProduction(staging));
    await assert.rejects(
      verifyLinkedInProduction({ ...production, projectRef }),
    );
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        production,
        inventory,
        false,
        false,
        false,
        false,
        false,
        false,
        true,
        false,
        true,
      ),
    );
    revision = "20261127071815";
    await assert.rejects(verifyLinkedInProduction());
    floor = "20261117030958";
    await assert.rejects(verifyLinkedInStaging());
    revision = "20261127080900";
    await assert.rejects(verifyHostedReleaseCompatibility(staging, inventory));
    ledger = false;
    await assert.rejects(verifyLinkedInStaging());
    ledger = true;
    stateFunction = false;
    await assert.rejects(verifyLinkedInStaging());
    stateFunction = true;
    assert.ok(
      statements.some((sql) => sql.includes("private.current_schema_state")),
    );
    assert.ok(
      !statements.some((sql) =>
        /\b(insert|update|delete|alter|create)\b/iu.test(sql),
      ),
    );
    // Earlier hosted sources and wrong floors are refused on both environments.
    for (const [head, minimum] of [
      ["20261028000544", "20261028000544"],
      ["20261030175501", "20261030175501"],
      ["20261030183436", "20261030175501"],
      ["20261030202059", "20261030202059"],
      ["20261030230042", "20261030202059"],
      ["20261030230359", "20261030202059"],
      ["20261030235629", "20261031000300"],
      ["20261031000100", "20261031000300"],
      ["20261031000300", "20261030202059"],
      ["20261031000400", "20261030202059"],
      [MAX_SCHEMA_REVISION, "20261030202059"],
    ] as const) {
      revision = head;
      floor = minimum;
      await assert.rejects(verifyProduction());
      await assert.rejects(verifyStaging());
    }
    revision = "20261030235629";
    floor = "20261030202059";
    await assert.rejects(verifyProduction({ ...production, projectRef }));
    await assert.rejects(
      verifyProduction({ ...production, environment: "staging" }),
    );
    await assert.rejects(verifyStaging({ ...staging, projectRef }));
    await assert.rejects(
      verifyStaging({ ...production, environment: "production" }),
    );
    await assert.rejects(
      verifyProduction(
        production,
        inventory.filter(({ version }) => version !== MAX_SCHEMA_REVISION),
      ),
    );
    await assert.rejects(
      verifyHostedReleaseCompatibility(
        production,
        inventory,
        false,
        false,
        false,
        false,
        false,
        true,
        true,
      ),
    );
    ledger = false;
    await assert.rejects(verifyProduction());
    ledger = true;
    stateFunction = false;
    await assert.rejects(verifyProduction());
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("Outreach CLI preview is read-only and apply provisions once after project and compatibility checks", async () => {
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const calls: string[] = [];
  const dependencies = {
    loadConfig: () => production,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      calls.push("provision");
    },
    readInventory: async () => inventory,
    runSupabase: (args: readonly string[]) => {
      calls.push(
        args.slice(0, 2).join(" ") +
          (args.includes("--dry-run") ? " --dry-run" : ""),
      );
      if (args[0] === "projects")
        return {
          status: 0,
          stdout: projectOutput({ id: production.projectRef }),
        };
      if (args[0] === "db" && args[1] === "push") return { status: 0 };
      assert.equal(args[0], "ssl-enforcement");
      assert.equal(args[1], "get");
      return {
        status: 0,
        stdout: JSON.stringify({
          currentConfig: { database: true },
          appliedSuccessfully: true,
        }),
      };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async (
      _config: HostedDatabaseProvisioningConfig,
      _inventory: readonly MigrationFile[],
      ...flags: (boolean | undefined)[]
    ) => {
      calls.push("compatibility");
      assert.deepEqual(flags, [
        false,
        false,
        false,
        false,
        false,
        false,
        true,
        false,
        false,
      ]);
    },
    waitForSsl: async () => {
      assert.fail("SSL is already enforced");
    },
  };
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--verify-outreach-contract-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["projects list", "compatibility"]);
  calls.length = 0;
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--apply-outreach-contract-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, [
    "projects list",
    "compatibility",
    "ssl-enforcement get",
    "db push --dry-run",
    "db push",
    "provision",
  ]);
  calls.length = 0;
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--apply-outreach-contract-bridge"],
      {
        ...dependencies,
        runSupabase: (args: readonly string[]) => {
          const result = dependencies.runSupabase(args);
          return args[0] === "db" && !args.includes("--dry-run")
            ? { status: 1 }
            : result;
        },
      },
    ),
    1,
  );
  assert.deepEqual(calls, [
    "projects list",
    "compatibility",
    "ssl-enforcement get",
    "db push --dry-run",
    "db push",
  ]);
  calls.length = 0;
  for (const mode of [
    "--verify-outreach-contract-bridge",
    "--apply-outreach-contract-bridge",
  ]) {
    assert.equal(
      await runHostedDatabaseProvisioningCli(["staging", mode], dependencies),
      1,
    );
  }
  assert.deepEqual(calls, []);
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--apply-outreach-contract-bridge"],
      {
        ...dependencies,
        verifyReleaseCompatibility: async () => {
          throw new Error("incompatible");
        },
      },
    ),
    1,
  );
  assert.deepEqual(calls, ["projects list"]);
});

test("the LinkedIn staging CLI verifies and applies only in staging", async () => {
  const calls: string[] = [];
  const dependencies = {
    loadConfig: () => config,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      calls.push("provision");
    },
    readInventory: async () => inventory,
    runSupabase: (args: readonly string[]) => {
      calls.push(
        args.slice(0, 2).join(" ") +
          (args.includes("--dry-run") ? " --dry-run" : ""),
      );
      if (args[0] === "projects") return { status: 0, stdout: projectOutput() };
      if (args[0] === "ssl-enforcement")
        return {
          status: 0,
          stdout: JSON.stringify({
            currentConfig: { database: true },
            appliedSuccessfully: true,
          }),
        };
      return { status: 0 };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async (
      _config: HostedDatabaseProvisioningConfig,
      _inventory: readonly MigrationFile[],
      ...flags: (boolean | undefined)[]
    ) => {
      calls.push("compatibility");
      assert.deepEqual(flags, [
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        true,
        false,
      ]);
    },
    waitForSsl: async () => {
      assert.fail("SSL is already enforced");
    },
  };
  for (const mode of [
    "--verify-linkedin-staging-bridge",
    "--apply-linkedin-staging-bridge",
  ]) {
    assert.equal(
      await runHostedDatabaseProvisioningCli(
        ["production", mode],
        dependencies,
      ),
      2,
    );
  }
  assert.deepEqual(calls, []);
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "--verify-linkedin-staging-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["projects list", "compatibility"]);
  calls.length = 0;
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["staging", "--apply-linkedin-staging-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, [
    "projects list",
    "compatibility",
    "ssl-enforcement get",
    "db push --dry-run",
    "db push",
    "provision",
  ]);
});

test("the LinkedIn production CLI verifies and applies only in production", async () => {
  const production = {
    ...config,
    environment: "production" as const,
    projectRef: "rnhlaavrhzcjalzhsomi",
  };
  const calls: string[] = [];
  const dependencies = {
    loadConfig: () => production,
    nowMilliseconds: () => 0,
    provisionAndVerify: async () => {
      calls.push("provision");
    },
    readInventory: async () => inventory,
    runSupabase: (args: readonly string[]) => {
      calls.push(
        args.slice(0, 2).join(" ") +
          (args.includes("--dry-run") ? " --dry-run" : ""),
      );
      if (args[0] === "projects")
        return {
          status: 0,
          stdout: projectOutput({ id: production.projectRef }),
        };
      if (args[0] === "ssl-enforcement")
        return {
          status: 0,
          stdout: JSON.stringify({
            currentConfig: { database: true },
            appliedSuccessfully: true,
          }),
        };
      return { status: 0 };
    },
    stderr: () => undefined,
    stdout: () => undefined,
    verifyReleaseCompatibility: async (
      _config: HostedDatabaseProvisioningConfig,
      _inventory: readonly MigrationFile[],
      ...flags: (boolean | undefined)[]
    ) => {
      calls.push("compatibility");
      assert.deepEqual(flags, [
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        false,
        true,
      ]);
    },
    waitForSsl: async () => {
      assert.fail("SSL is already enforced");
    },
  };
  for (const mode of [
    "--verify-linkedin-production-bridge",
    "--apply-linkedin-production-bridge",
  ]) {
    assert.equal(
      await runHostedDatabaseProvisioningCli(["staging", mode], dependencies),
      2,
    );
  }
  assert.deepEqual(calls, []);
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--verify-linkedin-production-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, ["projects list", "compatibility"]);
  calls.length = 0;
  assert.equal(
    await runHostedDatabaseProvisioningCli(
      ["production", "--apply-linkedin-production-bridge"],
      dependencies,
    ),
    0,
  );
  assert.deepEqual(calls, [
    "projects list",
    "compatibility",
    "ssl-enforcement get",
    "db push --dry-run",
    "db push",
    "provision",
  ]);
});

test("the runtime bridge refuses every reviewed restart boundary after its pinned release", async () => {
  const descriptors = Object.getOwnPropertyDescriptors(Client.prototype);
  let revision = "20261129093717";
  let floor = "20261127081500";
  let connects = 0;
  Object.defineProperties(Client.prototype, {
    connect: {
      configurable: true,
      value: async () => {
        connects += 1;
      },
    },
    end: { configurable: true, value: async () => undefined },
    query: {
      configurable: true,
      value: async (sql: string) => {
        if (sql.includes("to_regclass"))
          return {
            rows: [
              {
                has_migration_ledger: true,
                has_revision_table: true,
                has_state_function: true,
              },
            ],
          };
        if (sql.includes("private.current_schema_state"))
          return {
            rows: [
              { current_revision: revision, minimum_runtime_revision: floor },
            ],
          };
        assert.ok(
          [
            "begin transaction read only",
            "set local role provena_migrator",
            "commit",
            "rollback",
          ].includes(sql),
          "the compatibility preview must not write",
        );
        return { rows: [] };
      },
    },
  });
  const targets: HostedDatabaseProvisioningConfig[] = [
    { ...config, projectRef: "awlmdhtbmdygijyshhyp" },
    {
      ...config,
      environment: "production",
      projectRef: "rnhlaavrhzcjalzhsomi",
    },
  ];
  const verify = (
    target: HostedDatabaseProvisioningConfig,
    oldBridge = false,
  ) =>
    verifyHostedReleaseCompatibility(
      target,
      inventory,
      false,
      false,
      false,
      false,
      false,
      false,
      false,
      oldBridge,
      false,
      true,
    );
  try {
    const pairs: [string, string][] = [[revision, floor]];
    for (const migration of inventory.filter(
      (item) =>
        item.version > "20261129093717" && item.version <= "20261130143747",
    )) {
      const sql = readFileSync(
        new URL(
          "../../supabase/migrations/" + migration.filename,
          import.meta.url,
        ),
        "utf8",
      );
      const match =
        /insert into app[.]schema_revisions[\s\S]+?values\s*\(\s*'(\d{14})'\s*,\s*'(\d{14})'/iu.exec(
          sql,
        );
      assert.ok(match);
      pairs.push([match[1]!, match[2]!]);
    }
    assert.equal(pairs.length, 50);
    for (const target of targets) {
      for (const [head, minimum] of pairs) {
        revision = head;
        floor = minimum;
        await assert.rejects(verify(target));
        floor = "20261117030958";
        await assert.rejects(verify(target));
      }
      revision = "20261127080900";
      floor = "20261117030958";
      await assert.rejects(verify(target));
      revision = MAX_SCHEMA_REVISION;
      floor = MINIMUM_RUNTIME_SCHEMA_REVISION;
      await assert.rejects(verify(target));
      await assert.rejects(verify({ ...target, projectRef }));
      await assert.rejects(verify(target, true));
      assert.equal(
        connects,
        0,
        "the newer release cannot open a connection through the old bridge",
      );
    }
  } finally {
    Object.defineProperties(Client.prototype, descriptors);
  }
});

test("runtime bridge CLI preview selects one bridge and never provisions", async () => {
  for (const environment of ["staging", "production"] as const) {
    const target = {
      ...config,
      environment,
      projectRef:
        environment === "staging"
          ? "awlmdhtbmdygijyshhyp"
          : "rnhlaavrhzcjalzhsomi",
    };
    let verified = false;
    assert.equal(
      await runHostedDatabaseProvisioningCli(
        [environment, "--verify-runtime-contract-bridge"],
        {
          loadConfig: () => target,
          nowMilliseconds: () => 0,
          provisionAndVerify: async () => {
            assert.fail("preview must not provision");
          },
          readInventory: async () => inventory,
          runSupabase: (args) => {
            assert.deepEqual(args, ["projects", "list", "--output", "json"]);
            return {
              status: 0,
              stdout: projectOutput({ id: target.projectRef }),
            };
          },
          stderr: (message) => {
            assert.fail(message);
          },
          stdout: () => undefined,
          verifyReleaseCompatibility: async (
            received,
            receivedInventory,
            ...flags
          ) => {
            assert.equal(received, target);
            assert.equal(receivedInventory, inventory);
            assert.deepEqual(flags, [
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              false,
              true,
            ]);
            verified = true;
          },
          waitForSsl: async () => {
            assert.fail("preview must not alter SSL");
          },
        },
      ),
      0,
    );
    assert.equal(verified, true);
  }
});
