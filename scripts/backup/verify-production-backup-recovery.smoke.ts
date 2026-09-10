import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Client } from "pg";

import {
  MAX_SCHEMA_REVISION,
  MINIMUM_RUNTIME_SCHEMA_REVISION,
} from "../../packages/database/src/schema-compatibility.js";
import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import {
  readDatabaseTableInventory,
  readProductionBackupClassification,
  verifyDatabaseBackupClassification,
} from "./classification.js";
import {
  postgresDumpImage,
  systemCommandRunner,
} from "./create-production-backup.js";
import {
  createBackupFileRecord,
  verifyProductionBackupBundle,
  writeBoundAuthUserIds,
  writeProductionBackupManifest,
} from "./manifest.js";
import { provisionBackupDatabaseLogin } from "./provision-database-login.js";
import {
  enrichmentRecoveryFixture,
  seedEnrichmentRecoveryFixture,
  cleanEnrichmentRecoveryFixture,
  type EnrichmentRecoveryExpectation,
} from "./enrichment-recovery-fixture.js";
import {
  cleanSourcingSearchRecoveryFixture,
  seedSourcingSearchRecoveryFixture,
  sourcingSearchRecoveryFixture,
  type SourcingSearchRecoveryExpectation,
} from "./sourcing-search-recovery-fixture.js";
import {
  readProductionBackupRowCounts,
  restoreProductionBackupLocally,
  type ModernStrategyRecoveryFixtureExpectation,
} from "./verify-production-backup-recovery.js";

const smokeFailure = "Local production backup recovery smoke test failed.";
const strategySubmissionPolicyId = "a4000000-0000-4000-8000-000000000001";
const strategyAgentSubmissionPolicyId = "a4000000-0000-4000-8000-000000000002";
const strategyGenerationPromptId = "a4000000-0000-4000-8000-000000000003";
const strategyAgentPromptId = "a4000000-0000-4000-8000-000000000004";
const modernCompanyName = "Modern Strategy Recovery Company";
const modernRoleTitle = "Modern Strategy Recovery Engineer";
const roleSourceText = "Strong engineering experience.";
const companySourceText = "Builds recruiting operations software.";
const memberMessage = "Use a Principal Engineer title for this search.";
const assistantMessage =
  "A Principal Engineer title is grounded in the requested change.";
const generatedFilters = {
  schemaVersion: 1,
  root: {
    children: [
      {
        field: "current_title",
        id: "title",
        kind: "text",
        match: "phrase",
        polarity: "include",
        value: "Engineer",
      },
    ],
    id: "root",
    kind: "all",
  },
  hardConstraints: [],
} as const;
const appliedFilters = {
  ...generatedFilters,
  root: {
    ...generatedFilters.root,
    children: [
      { ...generatedFilters.root.children[0], value: "Principal Engineer" },
    ],
  },
} as const;
const strategyCriteria = {
  schemaVersion: 1,
  items: [
    {
      description: roleSourceText,
      effect: "positive",
      hardConstraintFilterIds: [],
      id: "engineering_fit",
      label: "Engineering fit",
      magnitude: 3,
      ordinal: 0,
      weightLabel: "high",
    },
  ],
} as const;
const companyBrainCoverage = {
  what_they_do: {
    coverage: "supported",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "Synthetic recovery evidence.",
  },
  stage_and_funding: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  competitor: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  talent_source: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
  selling_point: {
    coverage: "unknown",
    provenance: "cpl_edited",
    researched_at: null,
    human_edit_reason: "No verified fact.",
  },
} as const;

// Approving the Role Brain also asks for the Role's first sequence, so eight of
// these carry that request as well: its campaign and draft row, the AI run and
// the three sources it pins, the job run, the outbox row, the idempotency
// record, and the audit event.
const fixtureRowIncrements = Object.freeze({
  "app.ai_run_sources": 7n,
  "app.ai_runs": 3n,
  "app.audit_events": 8n,
  "app.campaign_copy_drafts": 1n,
  "app.campaigns": 2n,
  "app.campaign_versions": 1n,
  "app.campaign_steps": 2n,
  "app.campaign_publication_batches": 1n,
  "app.campaign_memberships": 1n,
  "app.candidacies": 1n,
  "app.candidate_state_events": 3n,
  "app.people": 1n,
  "app.person_identifiers": 1n,
  "app.enrichment_work_items": 1n,
  "app.enrichment_attempts": 1n,
  "app.enrichment_call_gate": 1n,
  "app.crust_token_rate_gate": 1n,
  "app.provider_connections": 1n,
  "app.companies": 2n,
  "app.company_brain_items": 1n,
  "app.company_brain_versions": 1n,
  "app.company_brains": 1n,
  "app.feedback_events": 1n,
  "app.idempotency_records": 6n,
  "app.job_runs": 4n,
  "app.members": 2n,
  "app.outbox_events": 5n,
  "app.role_brain_approvals": 1n,
  "app.role_brain_items": 1n,
  "app.role_brain_versions": 2n,
  "app.role_brains": 2n,
  "app.roles": 2n,
  "app.strategies": 2n,
  "app.sourcing_endpoint_call_gates": 1n,
  "app.sourcing_provider_attempts": 1n,
  "app.sourcing_run_jobs": 1n,
  "app.sourcing_runs": 1n,
  "app.sourcing_search_profile_references": 1n,
  "app.sourcing_search_quarantines": 1n,
  "app.sourcing_search_receipt_rows": 1n,
  "app.sourcing_search_receipts": 1n,
  "app.sourcing_search_replacement_authorizations": 1n,
  "app.sourcing_search_settlements": 1n,
  "app.person_profile_snapshots": 1n,
  "app.strategy_agent_turns": 1n,
  "app.strategy_ai_submission_buckets": 3n,
  "app.strategy_approvals": 2n,
  "app.strategy_change_proposals": 1n,
  "app.strategy_content_sources": 5n,
  "app.strategy_conversations": 1n,
  "app.strategy_criteria": 2n,
  "app.strategy_generation_jobs": 1n,
  "app.strategy_message_sources": 1n,
  "app.strategy_messages": 2n,
  "app.strategy_versions": 3n,
});

function fail(): never {
  throw new Error(smokeFailure);
}

function checkedDocker(arguments_: readonly string[]): void {
  if (systemCommandRunner().run("docker", arguments_).status !== 0) fail();
}

function localAdminUrl(): string {
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "supabase_admin";
  return connection.toString();
}

function localBackupLoginUrl(password: string): string {
  const connection = new URL(resolveLocalDatabaseConnectionUrl());
  connection.username = "provena_backup_login";
  connection.password = password;
  return connection.toString();
}

async function backupLoginExists(client: Client): Promise<boolean> {
  const result = await client.query<{ readonly role_count: number }>(
    `select pg_catalog.count(*)::integer as role_count
     from pg_catalog.pg_roles
     where rolname = 'provena_backup_login'`,
  );
  const roleCount = result.rows[0]?.role_count;
  if (result.rows.length !== 1 || (roleCount !== 0 && roleCount !== 1)) {
    fail();
  }
  return roleCount === 1;
}

async function recoveryDatabaseCount(client: Client): Promise<number> {
  const result = await client.query<{ readonly database_count: number }>(
    `select pg_catalog.count(*)::integer as database_count
     from pg_catalog.pg_database
     where datname like 'provena\_recovery\_%' escape '\\'`,
  );
  const count = result.rows[0]?.database_count;
  if (result.rows.length !== 1 || !Number.isSafeInteger(count)) fail();
  return count as number;
}

async function publishAndRegisterStrategyJob(
  client: Client,
  input: {
    readonly correlationId: string;
    readonly dispatchToken: string;
    readonly eventType: string;
    readonly jobId: string;
    readonly outboxEventId: string;
    readonly workflowRunId: string;
  },
): Promise<void> {
  const claimed = await client.query<{ readonly id: string }>(
    `select claimed.id::text
     from private.claim_outbox_events(1,300,$1::text,$2::uuid,$3::text[]) claimed`,
    [
      `recovery-smoke:${input.eventType}`,
      input.dispatchToken,
      [input.eventType],
    ],
  );
  if (
    claimed.rows.length !== 1 ||
    claimed.rows[0]?.id !== input.outboxEventId
  ) {
    fail();
  }
  const published = await client.query<{ readonly outcome: string }>(
    `select publication.outcome
     from private.mark_outbox_published(
       $1::uuid,$2::uuid,$1::uuid,pg_catalog.transaction_timestamp()
     ) publication`,
    [input.outboxEventId, input.dispatchToken],
  );
  if (published.rows[0]?.outcome !== "finalized") fail();
  const registered = await client.query<{ readonly outcome: string }>(
    `select registration.outcome
     from private.register_strategy_workflow_run(
       $1::uuid,$2::uuid,$3::text,$4::uuid
     ) registration`,
    [
      input.jobId,
      input.outboxEventId,
      input.workflowRunId,
      input.correlationId,
    ],
  );
  if (registered.rows[0]?.outcome !== "registered") fail();
}

async function runSmoke(): Promise<void> {
  const root = mkdtempSync(path.join(tmpdir(), "provena-recovery-smoke-"));
  const databaseDirectory = path.join(root, "database");
  mkdirSync(databaseDirectory, { mode: 0o700 });
  const runner = systemCommandRunner();
  const source = new Client({
    application_name: "provena_backup_recovery_smoke_source",
    connectionString: localAdminUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let sourceConnected = false;
  let snapshotLoginOwned = false;
  const syntheticAuthUserId = randomUUID();
  const syntheticMemberId = randomUUID();
  const syntheticCompanyId = randomUUID();
  const syntheticRoleId = randomUUID();
  const syntheticRoleBrainId = randomUUID();
  const syntheticRoleBrainVersionId = randomUUID();
  const syntheticStrategyId = randomUUID();
  const syntheticStrategyVersionId = randomUUID();
  const syntheticStrategyApprovalId = randomUUID();
  const syntheticBucketId = randomUUID();
  const modernAuthUserId = randomUUID();
  const modernMemberId = randomUUID();
  const modernCompanyId = randomUUID();
  const modernRoleId = randomUUID();
  const modernRoleBrainId = randomUUID();
  const modernRoleBrainVersionId = randomUUID();
  const modernRoleBrainItemId = randomUUID();
  const modernRoleBrainApprovalCorrelationId = randomUUID();
  const modernCompanyBrainId = randomUUID();
  const modernCompanyBrainVersionId = randomUUID();
  const modernCompanyBrainItemId = randomUUID();
  const modernStrategyId = randomUUID();
  const sourcingRunId = randomUUID();
  const sourcingJobId = randomUUID();
  const sourcingOutboxEventId = randomUUID();
  const sourcingCorrelationId = randomUUID();
  const sourcingAttemptId = randomUUID();
  const sourcingClaimToken = randomUUID();
  const sourcingPermitId = randomUUID();
  const generationIdempotencyKey = randomUUID();
  const generationCorrelationId = randomUUID();
  const generationDispatchToken = randomUUID();
  const generationClaimToken = randomUUID();
  const generationWorkflowRunId = `recovery-smoke:generation:${modernStrategyId}`;
  const agentIdempotencyKey = randomUUID();
  const agentCorrelationId = randomUUID();
  const agentDispatchToken = randomUUID();
  const agentClaimToken = randomUUID();
  const agentWorkflowRunId = `recovery-smoke:agent:${modernStrategyId}`;
  const confirmIdempotencyKey = randomUUID();
  const confirmCorrelationId = randomUUID();
  const approvalIdempotencyKey = randomUUID();
  const approvalCorrelationId = randomUUID();
  let initialRows: Readonly<Record<string, string>> = Object.freeze({});
  let modernExpectation: ModernStrategyRecoveryFixtureExpectation | undefined;
  let enrichmentExpectation: EnrichmentRecoveryExpectation | undefined;
  let sourcingSearchExpectation: SourcingSearchRecoveryExpectation | undefined;
  const enrichmentFixture = enrichmentRecoveryFixture(
    syntheticCompanyId,
    syntheticRoleId,
    syntheticMemberId,
  );
  try {
    await source.connect();
    sourceConnected = true;
    if (await backupLoginExists(source)) fail();
    snapshotLoginOwned = true;
    const snapshotLoginPassword = `local-${randomUUID()}`;
    await provisionBackupDatabaseLogin({
      backupUrl: localBackupLoginUrl(snapshotLoginPassword),
      directUrl: resolveLocalDatabaseConnectionUrl(),
      password: snapshotLoginPassword,
      projectRef: "local-snapshot-proof",
    });
    await source.query("drop role provena_backup_login");
    snapshotLoginOwned = false;

    const initialRecoveryDatabases = await recoveryDatabaseCount(source);
    const classification = readProductionBackupClassification();
    const database = verifyDatabaseBackupClassification(
      classification,
      await readDatabaseTableInventory(source),
    );
    initialRows = await readProductionBackupRowCounts(
      source,
      Object.keys(fixtureRowIncrements),
    );

    await source.query("begin");
    try {
      await source.query("insert into auth.users (id) values ($1::uuid)", [
        syntheticAuthUserId,
      ]);
      await source.query(
        `insert into app.members (id, auth_user_id, email)
         values ($1::uuid, $2::uuid, $3::extensions.citext)`,
        [
          syntheticMemberId,
          syntheticAuthUserId,
          `recovery-smoke-${syntheticMemberId}@example.invalid`,
        ],
      );
      await source.query(
        `insert into app.companies (
           id, name, slug, status, time_zone, created_by_member_id
         ) values (
           $1::uuid, 'Recovery smoke Company', $2::text,
           'active', 'UTC', $3::uuid
         )`,
        [
          syntheticCompanyId,
          `recovery-smoke-${syntheticCompanyId}`,
          syntheticMemberId,
        ],
      );
      await source.query(
        `insert into app.roles (
           id, company_id, title, status, weekly_approval_target,
           created_by_member_id
         ) values (
           $1::uuid, $2::uuid, 'Recovery smoke Role', 'draft', 3, $3::uuid
         )`,
        [syntheticRoleId, syntheticCompanyId, syntheticMemberId],
      );
      await source.query(
        `insert into app.role_brains (id, role_id)
         values ($1::uuid, $2::uuid)`,
        [syntheticRoleBrainId, syntheticRoleId],
      );
      await source.query(
        `insert into app.role_brain_versions (
           id, role_brain_id, version_number, source, schema_version,
           content_checksum, section_coverage_json, created_by_member_id
         ) values (
           $1::uuid, $2::uuid, 1, 'human_edit', 1,
           pg_catalog.repeat('a', 64), '{}'::jsonb, $3::uuid
         )`,
        [syntheticRoleBrainVersionId, syntheticRoleBrainId, syntheticMemberId],
      );
      await source.query(
        `insert into app.strategies (
           id, role_id, company_id, current_version_id,
           latest_approved_version_id
         ) values (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $4::uuid
         )`,
        [
          syntheticStrategyId,
          syntheticRoleId,
          syntheticCompanyId,
          syntheticStrategyVersionId,
        ],
      );
      await source.query(
        `insert into app.strategy_versions (
           id, strategy_id, version_number, source, role_brain_version_id,
           filters_json, filters_display_text, criteria_display_text,
           generation_prompt, schema_version
         ) values (
           $1::uuid, $2::uuid, 1, 'prompt_generated', $3::uuid,
           '{}'::jsonb, 'Legacy filters', 'Legacy criteria',
           'Legacy recovery fixture prompt', 1
         )`,
        [
          syntheticStrategyVersionId,
          syntheticStrategyId,
          syntheticRoleBrainVersionId,
        ],
      );
      await source.query(
        `insert into app.strategy_approvals (
           id, strategy_version_id, approval_schema_version,
           approved_by_member_id, approved_at
         ) values (
           $1::uuid, $2::uuid, 1, $3::uuid,
           pg_catalog.transaction_timestamp()
         )`,
        [
          syntheticStrategyApprovalId,
          syntheticStrategyVersionId,
          syntheticMemberId,
        ],
      );
      await source.query(
        `insert into app.strategy_ai_submission_buckets (
           id, capability, member_id, role_id, company_id, bucket_date,
           submission_policy_id, submission_count
         ) values (
           $1::uuid, 'strategy_generation', $2::uuid, $3::uuid, $4::uuid,
           '2026-09-03'::date, $5::uuid, 3
         )`,
        [
          syntheticBucketId,
          syntheticMemberId,
          syntheticRoleId,
          syntheticCompanyId,
          strategySubmissionPolicyId,
        ],
      );

      await source.query("insert into auth.users (id) values ($1::uuid)", [
        modernAuthUserId,
      ]);
      await source.query("set local role provena_migrator");
      await source.query(
        `insert into app.members (
           id,auth_user_id,email,display_name,status
         ) values (
           $1::uuid,$2::uuid,$3::extensions.citext,
           'Modern Strategy Recovery Member','active'
         )`,
        [
          modernMemberId,
          modernAuthUserId,
          `modern-recovery-${modernMemberId}@example.invalid`,
        ],
      );
      await source.query(
        `insert into app.companies (
           id,name,slug,status,time_zone,created_by_member_id
         ) values (
           $1::uuid,$2::text,$3::extensions.citext,
           'active','UTC',$4::uuid
         )`,
        [
          modernCompanyId,
          modernCompanyName,
          `modern-recovery-${modernCompanyId}`,
          modernMemberId,
        ],
      );
      await source.query(
        `insert into app.roles (
           id,company_id,title,status,weekly_approval_target,time_zone,
           created_by_member_id
         ) values (
           $1::uuid,$2::uuid,$3::text,'draft',3,'UTC',$4::uuid
         )`,
        [modernRoleId, modernCompanyId, modernRoleTitle, modernMemberId],
      );
      await source.query(
        `insert into app.strategies (id,role_id,company_id)
         values ($1::uuid,$2::uuid,$3::uuid)`,
        [modernStrategyId, modernRoleId, modernCompanyId],
      );
      await source.query(
        `insert into app.role_brains (id,role_id)
         values ($1::uuid,$2::uuid)`,
        [modernRoleBrainId, modernRoleId],
      );
      await source.query(
        `insert into app.role_brain_versions (
           id,role_brain_id,version_number,source,schema_version,
           content_checksum,section_coverage_json,created_by_member_id
         ) values (
           $1::uuid,$2::uuid,1,'human_edit',1,pg_catalog.repeat('a',64),
           '{
             "must_have":"covered",
             "nice_to_have":"not_covered",
             "anti_pattern":"not_covered",
             "target_company":"not_covered",
             "target_background":"not_covered",
             "salary_band":"not_covered",
             "location_rule":"not_covered",
             "seniority":"not_covered",
             "selling_point":"not_covered"
           }'::jsonb,$3::uuid
         )`,
        [modernRoleBrainVersionId, modernRoleBrainId, modernMemberId],
      );
      await source.query(
        `insert into app.role_brain_items (
           id,role_brain_version_id,stable_key,section,display_text,
           structured_value_json,ordinal,origin_kind,created_by_member_id,
           evidence_exemption_reason
         ) values (
           $1::uuid,$2::uuid,'must_have:engineering','must_have',$3::text,
           null,0,'human_authored',$4::uuid,'Synthetic recovery fact.'
         )`,
        [
          modernRoleBrainItemId,
          modernRoleBrainVersionId,
          roleSourceText,
          modernMemberId,
        ],
      );
      await source.query(
        `update app.role_brains
         set current_version_id=$2::uuid,
           updated_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid`,
        [modernRoleBrainId, modernRoleBrainVersionId],
      );
      await source.query(
        `insert into app.company_brains (id,company_id)
         values ($1::uuid,$2::uuid)`,
        [modernCompanyBrainId, modernCompanyId],
      );
      await source.query(
        `insert into app.company_brain_versions (
           id,company_brain_id,version_number,source,schema_version,
           content_checksum,section_coverage_json,created_by_member_id
         ) values (
           $1::uuid,$2::uuid,1,'human_edit',2,pg_catalog.repeat('b',64),
           $3::jsonb,$4::uuid
         )`,
        [
          modernCompanyBrainVersionId,
          modernCompanyBrainId,
          JSON.stringify(companyBrainCoverage),
          modernMemberId,
        ],
      );
      await source.query(
        `insert into app.company_brain_items (
           id,company_brain_version_id,section,display_text,
           structured_value_json,ordinal,stable_key,origin_kind,
           created_by_member_id
         ) values (
           $1::uuid,$2::uuid,'what_they_do',$3::text,null,0,
           'what_they_do:product','human_authored',$4::uuid
         )`,
        [
          modernCompanyBrainItemId,
          modernCompanyBrainVersionId,
          companySourceText,
          modernMemberId,
        ],
      );
      await source.query(
        `update app.company_brains
         set current_version_id=$2::uuid,lock_version=1,
           updated_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid`,
        [modernCompanyBrainId, modernCompanyBrainVersionId],
      );
      const activatedPrompts = await source.query(
        `update app.ai_prompt_versions
         set activated_at=pg_catalog.transaction_timestamp()
         where id=any($1::uuid[])
           and activated_at is null and retired_at is null`,
        [[strategyGenerationPromptId, strategyAgentPromptId]],
      );
      if (activatedPrompts.rowCount !== 2) fail();

      await source.query("set local role provena_web");
      const roleBrainApproval = await source.query<{
        readonly outcome: string;
      }>(
        `select approved.outcome
         from private.approve_role_brain(
           $1::uuid,$2::uuid,$3::uuid,0,$4::uuid,$5::uuid
         ) approved`,
        [
          modernMemberId,
          modernAuthUserId,
          modernRoleId,
          modernRoleBrainVersionId,
          modernRoleBrainApprovalCorrelationId,
        ],
      );
      if (roleBrainApproval.rows[0]?.outcome !== "approved") fail();

      await source.query("set local role provena_migrator");
      const sourceChecksums = await source.query<{
        readonly company_source_checksum: string;
        readonly member_message_checksum: string;
        readonly role_source_checksum: string;
      }>(
        `select private.strategy_sha256($1::text) as role_source_checksum,
           private.strategy_sha256($2::text) as company_source_checksum,
           private.strategy_sha256($3::text) as member_message_checksum`,
        [roleSourceText, companySourceText, memberMessage],
      );
      const sourceChecksum = sourceChecksums.rows[0];
      if (sourceChecksum === undefined) fail();
      const generatedGrounding = {
        schemaVersion: 1,
        entries: [
          {
            block: "filters",
            itemKey: "title",
            sources: [
              {
                sourceKind: "role_brain_item",
                sourceKey: "role_source_001",
                contentChecksum: sourceChecksum.role_source_checksum,
              },
              {
                sourceKind: "company_brain_item",
                sourceKey: "company_source_001",
                contentChecksum: sourceChecksum.company_source_checksum,
              },
            ],
          },
          {
            block: "criteria",
            itemKey: "engineering_fit",
            sources: [
              {
                sourceKind: "role_brain_item",
                sourceKey: "role_source_001",
                contentChecksum: sourceChecksum.role_source_checksum,
              },
            ],
          },
        ],
      } as const;
      const generatedChecksums = await source.query<{
        readonly content_checksum: string;
        readonly grounding_checksum: string;
      }>(
        `select private.strategy_content_checksum($1::jsonb,$2::jsonb)
             as content_checksum,
           private.strategy_grounding_checksum($3::jsonb)
             as grounding_checksum`,
        [
          JSON.stringify(generatedFilters),
          JSON.stringify(strategyCriteria),
          JSON.stringify(generatedGrounding),
        ],
      );
      const generatedChecksum = generatedChecksums.rows[0];
      if (generatedChecksum === undefined) fail();

      await source.query("set local role provena_web");
      const generationRequest = await source.query<{
        readonly job_id: string | null;
        readonly outbox_event_id: string | null;
        readonly outcome: string;
      }>(
        `select requested.outcome,requested.job_id::text,
           requested.outbox_event_id::text
         from private.request_strategy_generation(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,null::uuid,0,
           $6::uuid,$7::uuid
         ) requested`,
        [
          modernMemberId,
          modernAuthUserId,
          modernRoleId,
          modernRoleBrainVersionId,
          modernCompanyBrainVersionId,
          generationIdempotencyKey,
          generationCorrelationId,
        ],
      );
      const requestedGeneration = generationRequest.rows[0];
      if (
        requestedGeneration?.outcome !== "created" ||
        requestedGeneration.job_id === null ||
        requestedGeneration.outbox_event_id === null
      ) {
        fail();
      }
      await source.query("set local role provena_migrator");
      const generationFingerprint = await source.query<{
        readonly coverage_checksum: string;
        readonly input_manifest_checksum: string;
      }>(
        `select detail_row.coverage_checksum,
           detail_row.input_manifest_checksum
         from app.strategy_generation_jobs detail_row
         where detail_row.job_run_id=$1::uuid`,
        [requestedGeneration.job_id],
      );
      const generationInputFingerprint = generationFingerprint.rows[0];
      if (
        generationFingerprint.rows.length !== 1 ||
        generationInputFingerprint === undefined
      ) {
        fail();
      }

      await source.query("set local role provena_worker");
      await publishAndRegisterStrategyJob(source, {
        correlationId: generationCorrelationId,
        dispatchToken: generationDispatchToken,
        eventType: "provena/strategy.generate.requested.v1",
        jobId: requestedGeneration.job_id,
        outboxEventId: requestedGeneration.outbox_event_id,
        workflowRunId: generationWorkflowRunId,
      });
      const generationClaim = await source.query<{
        readonly ai_run_id: string | null;
        readonly outcome: string;
      }>(
        `select claimed.outcome,claimed.ai_run_id::text
         from private.claim_strategy_generation(
           $1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,120
         ) claimed`,
        [
          requestedGeneration.job_id,
          requestedGeneration.outbox_event_id,
          generationWorkflowRunId,
          generationCorrelationId,
          generationClaimToken,
        ],
      );
      const claimedGeneration = generationClaim.rows[0];
      if (
        claimedGeneration?.outcome !== "claimed" ||
        claimedGeneration.ai_run_id === null
      ) {
        fail();
      }
      const generationInput = await source.query<{ readonly outcome: string }>(
        `select loaded.outcome
         from private.load_strategy_generation_input($1::uuid,$2::uuid) loaded`,
        [requestedGeneration.job_id, generationClaimToken],
      );
      if (generationInput.rows[0]?.outcome !== "loaded") fail();
      const generatedOutput = {
        schemaVersion: 1,
        content: { filters: generatedFilters, criteria: strategyCriteria },
        grounding: generatedGrounding,
      } as const;
      const generationCompletion = await source.query<{
        readonly outcome: string;
        readonly source_count: number;
        readonly version_id: string | null;
      }>(
        `select completed.outcome,completed.version_id::text,
           completed.source_count
         from private.complete_strategy_generation(
           $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::text,
           10,20,'reported','recovery-smoke-generation-response'
         ) completed`,
        [
          requestedGeneration.job_id,
          claimedGeneration.ai_run_id,
          generationClaimToken,
          JSON.stringify(generatedOutput),
          generatedChecksum.content_checksum,
          generatedChecksum.grounding_checksum,
        ],
      );
      const completedGeneration = generationCompletion.rows[0];
      if (
        completedGeneration?.outcome !== "created" ||
        completedGeneration.version_id === null ||
        completedGeneration.source_count !== 3
      ) {
        fail();
      }

      await source.query("set local role provena_web");
      const agentSubmit = await source.query<{
        readonly conversation_id: string | null;
        readonly job_id: string | null;
        readonly member_message_id: string | null;
        readonly outbox_event_id: string | null;
        readonly outcome: string;
      }>(
        `select submitted.outcome,submitted.conversation_id::text,
           submitted.member_message_id::text,submitted.job_id::text,
           submitted.outbox_event_id::text
         from private.submit_strategy_agent_message(
           $1::uuid,$2::uuid,$3::uuid,null::uuid,$4::uuid,$5::text,1,
           $6::uuid,$7::uuid,$8::text,$9::uuid,$10::uuid
         ) submitted`,
        [
          modernMemberId,
          modernAuthUserId,
          modernRoleId,
          completedGeneration.version_id,
          generatedChecksum.content_checksum,
          modernRoleBrainVersionId,
          modernCompanyBrainVersionId,
          memberMessage,
          agentIdempotencyKey,
          agentCorrelationId,
        ],
      );
      const submittedAgent = agentSubmit.rows[0];
      if (
        submittedAgent?.outcome !== "created" ||
        submittedAgent.conversation_id === null ||
        submittedAgent.member_message_id === null ||
        submittedAgent.job_id === null ||
        submittedAgent.outbox_event_id === null
      ) {
        fail();
      }

      await source.query("set local role provena_worker");
      await publishAndRegisterStrategyJob(source, {
        correlationId: agentCorrelationId,
        dispatchToken: agentDispatchToken,
        eventType: "provena/strategy-agent.respond.requested.v1",
        jobId: submittedAgent.job_id,
        outboxEventId: submittedAgent.outbox_event_id,
        workflowRunId: agentWorkflowRunId,
      });
      const agentClaim = await source.query<{
        readonly ai_run_id: string | null;
        readonly outcome: string;
      }>(
        `select claimed.outcome,claimed.ai_run_id::text
         from private.claim_strategy_agent_turn(
           $1::uuid,$2::uuid,$3::text,$4::uuid,$5::uuid,120
         ) claimed`,
        [
          submittedAgent.job_id,
          submittedAgent.outbox_event_id,
          agentWorkflowRunId,
          agentCorrelationId,
          agentClaimToken,
        ],
      );
      const claimedAgent = agentClaim.rows[0];
      if (
        claimedAgent?.outcome !== "claimed" ||
        claimedAgent.ai_run_id === null
      ) {
        fail();
      }
      const agentInput = await source.query<{ readonly outcome: string }>(
        `select loaded.outcome
         from private.load_strategy_agent_input($1::uuid,$2::uuid) loaded`,
        [submittedAgent.job_id, agentClaimToken],
      );
      if (agentInput.rows[0]?.outcome !== "loaded") fail();
      await source.query("set local role provena_migrator");
      const turnFingerprint = await source.query<{
        readonly history_manifest_checksum: string;
        readonly input_code_point_count: number;
        readonly input_envelope_checksum: string;
        readonly input_utf8_byte_count: number;
        readonly message_history_through_sequence_number: number;
      }>(
        `select turn_row.history_manifest_checksum,
           turn_row.input_envelope_checksum,turn_row.input_utf8_byte_count,
           turn_row.input_code_point_count,
           turn_row.message_history_through_sequence_number
         from app.strategy_agent_turns turn_row
         where turn_row.job_run_id=$1::uuid`,
        [submittedAgent.job_id],
      );
      const fingerprint = turnFingerprint.rows[0];
      if (fingerprint === undefined) fail();
      const agentSource = {
        claimKey: "member_request",
        sourceKind: "member_message",
        sequenceNumber: fingerprint.message_history_through_sequence_number,
      } as const;
      const proposal = {
        schemaVersion: 1,
        changedBlocks: ["filters"],
        filters: appliedFilters,
        criteria: null,
        sources: [agentSource],
      } as const;
      const agentOutput = {
        schemaVersion: 1,
        kind: "proposed_change",
        message: assistantMessage,
        proposal,
        sources: [agentSource],
      } as const;
      const readableDiff = {
        schemaVersion: 1,
        changedBlocks: ["filters"],
      } as const;
      const proposalChecksums = await source.query<{
        readonly diff_checksum: string;
        readonly proposal_checksum: string;
      }>(
        `with checksum as (
           select private.strategy_sha256(
             private.strategy_canonical_json($1::jsonb)
           ) as diff_checksum
         )
         select checksum.diff_checksum,
           private.strategy_agent_proposal_checksum(
             $2::uuid,$3::uuid,$4::text,$5::text,1,$6::uuid,
             array['filters']::text[],$7::jsonb,'null'::jsonb,
             checksum.diff_checksum,false
           ) as proposal_checksum
         from checksum`,
        [
          JSON.stringify(readableDiff),
          modernStrategyId,
          completedGeneration.version_id,
          generatedChecksum.content_checksum,
          generatedChecksum.grounding_checksum,
          submittedAgent.member_message_id,
          JSON.stringify(appliedFilters),
        ],
      );
      const proposalChecksum = proposalChecksums.rows[0];
      if (proposalChecksum === undefined) fail();
      await source.query("set local role provena_worker");
      const agentCompletion = await source.query<{
        readonly assistant_message_id: string | null;
        readonly outcome: string;
        readonly proposal_id: string | null;
        readonly proposal_status: string | null;
        readonly source_count: number;
      }>(
        `select completed.outcome,completed.assistant_message_id::text,
           completed.proposal_id::text,completed.proposal_status,
           completed.source_count
         from private.complete_strategy_agent_turn(
           $1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5::text,$6::text,
           11,13,'reported','recovery-smoke-agent-response'
         ) completed`,
        [
          submittedAgent.job_id,
          claimedAgent.ai_run_id,
          agentClaimToken,
          JSON.stringify(agentOutput),
          proposalChecksum.proposal_checksum,
          proposalChecksum.diff_checksum,
        ],
      );
      const completedAgent = agentCompletion.rows[0];
      if (
        completedAgent?.outcome !== "created" ||
        completedAgent.assistant_message_id === null ||
        completedAgent.proposal_id === null ||
        completedAgent.proposal_status !== "pending" ||
        completedAgent.source_count !== 1
      ) {
        fail();
      }

      await source.query("set local role provena_web");
      const confirmation = await source.query<{
        readonly content_checksum: string | null;
        readonly feedback_event_id: string | null;
        readonly grounding_checksum: string | null;
        readonly outcome: string;
        readonly strategy_root_lock_version: string | null;
        readonly strategy_version_id: string | null;
        readonly strategy_version_number: number | null;
      }>(
        `select confirmed.outcome,confirmed.strategy_version_id::text,
           confirmed.strategy_version_number,confirmed.feedback_event_id::text,
           confirmed.content_checksum,confirmed.grounding_checksum,
           confirmed.strategy_root_lock_version::text
         from private.confirm_strategy_change_proposal(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::uuid,$7::text,1,
           false,$8::uuid,$9::uuid
         ) confirmed`,
        [
          modernMemberId,
          modernAuthUserId,
          modernRoleId,
          completedAgent.proposal_id,
          proposalChecksum.proposal_checksum,
          completedGeneration.version_id,
          generatedChecksum.content_checksum,
          confirmIdempotencyKey,
          confirmCorrelationId,
        ],
      );
      const confirmed = confirmation.rows[0];
      if (
        confirmed?.outcome !== "confirmed" ||
        confirmed.strategy_version_id === null ||
        confirmed.strategy_version_number !== 2 ||
        confirmed.feedback_event_id === null ||
        confirmed.content_checksum === null ||
        confirmed.grounding_checksum === null ||
        confirmed.strategy_root_lock_version !== "2"
      ) {
        fail();
      }
      const approval = await source.query<{
        readonly approval_id: string | null;
        readonly outcome: string;
        readonly strategy_root_lock_version: string | null;
      }>(
        `select approved.outcome,approved.approval_id::text,
           approved.strategy_root_lock_version::text
         from private.approve_strategy(
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,2,$6::uuid,$7::uuid
         ) approved`,
        [
          modernMemberId,
          modernAuthUserId,
          modernRoleId,
          confirmed.strategy_version_id,
          confirmed.content_checksum,
          approvalIdempotencyKey,
          approvalCorrelationId,
        ],
      );
      const approved = approval.rows[0];
      if (
        approved?.outcome !== "created" ||
        approved.approval_id === null ||
        approved.strategy_root_lock_version !== "3"
      ) {
        fail();
      }

      await source.query("set local role provena_migrator");
      const activatedRole = await source.query(
        `update app.roles
         set status='active',activated_at=pg_catalog.transaction_timestamp()
         where id=$1::uuid and status='draft'
         returning id`,
        [modernRoleId],
      );
      if (activatedRole.rowCount !== 1) fail();
      const roleBrainApprovalId = await source.query<{
        readonly id: string;
      }>(
        `select approval_row.id::text
         from app.role_brain_approvals approval_row
         where approval_row.role_brain_version_id=$1::uuid`,
        [modernRoleBrainVersionId],
      );
      const buckets = await source.query<{
        readonly bucket_date: string;
        readonly capability: string;
        readonly id: string;
        readonly submission_policy_id: string;
      }>(
        `select bucket_row.id::text,bucket_row.capability,
           bucket_row.bucket_date::text,bucket_row.submission_policy_id::text
         from app.strategy_ai_submission_buckets bucket_row
         where bucket_row.member_id=$1::uuid and bucket_row.role_id=$2::uuid
         order by bucket_row.capability`,
        [modernMemberId, modernRoleId],
      );
      const generationBucket = buckets.rows.find(
        ({ capability }) => capability === "strategy_generation",
      );
      const agentBucket = buckets.rows.find(
        ({ capability }) => capability === "strategy_agent_response",
      );
      if (
        roleBrainApprovalId.rows.length !== 1 ||
        generationBucket === undefined ||
        agentBucket === undefined ||
        buckets.rows.length !== 2 ||
        generationBucket.submission_policy_id !== strategySubmissionPolicyId ||
        agentBucket.submission_policy_id !== strategyAgentSubmissionPolicyId
      ) {
        fail();
      }

      await source.query("set local role provena_worker");
      const readiness = await source.query<{
        readonly criteria_json: unknown;
        readonly filters_json: unknown;
        readonly grounding_json: unknown;
        readonly outcome: string;
      }>(
        `select ready.outcome,ready.filters_json,ready.criteria_json,
           ready.grounding_json
         from private.load_approved_strategy_for_sourcing($1::uuid) ready`,
        [modernRoleId],
      );
      const ready = readiness.rows[0];
      if (ready?.outcome !== "ready") fail();

      modernExpectation = {
        actorAuthUserId: modernAuthUserId,
        actorMemberId: modernMemberId,
        companyBrain: {
          contentChecksum: "b".repeat(64),
          id: modernCompanyBrainId,
          itemContentChecksum: sourceChecksum.company_source_checksum,
          itemId: modernCompanyBrainItemId,
          itemText: companySourceText,
          lockVersion: "1",
          versionId: modernCompanyBrainVersionId,
        },
        companyId: modernCompanyId,
        companyName: modernCompanyName,
        generation: {
          aiRunId: claimedGeneration.ai_run_id,
          bucketDate: generationBucket.bucket_date,
          bucketId: generationBucket.id,
          correlationId: generationCorrelationId,
          coverageChecksum: generationInputFingerprint.coverage_checksum,
          idempotencyKey: generationIdempotencyKey,
          inputManifestChecksum:
            generationInputFingerprint.input_manifest_checksum,
          jobId: requestedGeneration.job_id,
          outboxEventId: requestedGeneration.outbox_event_id,
          providerResponseId: "recovery-smoke-generation-response",
          workflowRunId: generationWorkflowRunId,
        },
        roleBrain: {
          approvalCorrelationId: modernRoleBrainApprovalCorrelationId,
          approvalId: roleBrainApprovalId.rows[0]?.id ?? "",
          contentChecksum: "a".repeat(64),
          id: modernRoleBrainId,
          itemContentChecksum: sourceChecksum.role_source_checksum,
          itemId: modernRoleBrainItemId,
          itemText: roleSourceText,
          lockVersion: "1",
          versionId: modernRoleBrainVersionId,
        },
        roleId: modernRoleId,
        roleTitle: modernRoleTitle,
        strategy: {
          appliedContentChecksum: confirmed.content_checksum,
          appliedGroundingChecksum: confirmed.grounding_checksum,
          appliedVersionId: confirmed.strategy_version_id,
          approvalId: approved.approval_id,
          criteriaJson: ready.criteria_json,
          filtersJson: ready.filters_json,
          generatedContentChecksum: generatedChecksum.content_checksum,
          generatedGroundingChecksum: generatedChecksum.grounding_checksum,
          generatedVersionId: completedGeneration.version_id,
          groundingJson: ready.grounding_json,
          id: modernStrategyId,
          rootLockVersion: approved.strategy_root_lock_version,
        },
        agent: {
          aiRunId: claimedAgent.ai_run_id,
          approvalCorrelationId,
          approvalIdempotencyKey,
          assistantMessage,
          assistantMessageId: completedAgent.assistant_message_id,
          bucketDate: agentBucket.bucket_date,
          bucketId: agentBucket.id,
          confirmCorrelationId,
          confirmIdempotencyKey,
          conversationId: submittedAgent.conversation_id,
          correlationId: agentCorrelationId,
          diffChecksum: proposalChecksum.diff_checksum,
          feedbackEventId: confirmed.feedback_event_id,
          historyManifestChecksum: fingerprint.history_manifest_checksum,
          idempotencyKey: agentIdempotencyKey,
          inputCodePointCount: fingerprint.input_code_point_count,
          inputEnvelopeChecksum: fingerprint.input_envelope_checksum,
          inputUtf8ByteCount: fingerprint.input_utf8_byte_count,
          jobId: submittedAgent.job_id,
          memberMessage,
          memberMessageContentChecksum: sourceChecksum.member_message_checksum,
          memberMessageId: submittedAgent.member_message_id,
          outboxEventId: submittedAgent.outbox_event_id,
          proposalChecksum: proposalChecksum.proposal_checksum,
          proposalId: completedAgent.proposal_id,
          providerResponseId: "recovery-smoke-agent-response",
          workflowRunId: agentWorkflowRunId,
        },
      };

      await source.query("reset role");
      await source.query("set local session_replication_role='replica'");
      const restoredPrompts = await source.query(
        `update app.ai_prompt_versions
         set activated_at=null
         where id=any($1::uuid[]) and activated_at is not null`,
        [[strategyGenerationPromptId, strategyAgentPromptId]],
      );
      if (restoredPrompts.rowCount !== 2) fail();
      await source.query("set local session_replication_role='origin'");
      await source.query("set constraints all immediate");
      await source.query("commit");
    } catch (error) {
      await source.query("rollback").catch(() => undefined);
      throw error;
    }
    if (modernExpectation === undefined) fail();
    await source.query("begin");
    try {
      await source.query("set constraints all deferred");
      const expected = await seedEnrichmentRecoveryFixture(
        source,
        enrichmentFixture,
      );
      if (modernExpectation === undefined) fail();
      await source.query(
        `insert into app.sourcing_runs(
           id,role_id,run_number,source,strategy_version_id,
           role_brain_version_id,company_brain_version_id,requested_batch_size,
           status,provider_query_json,requested_by_member_id
         ) values(
           $1::uuid,$2::uuid,1,'crust_search',$3::uuid,$4::uuid,$5::uuid,
           100,'queued',jsonb_build_object(
             'fields',jsonb_build_array(
               'crustdata_person_id','basic_profile.name',
               'basic_profile.headline','basic_profile.current_title',
               'basic_profile.location',
               'professional_network.profile_picture_permalink',
               'social_handles.professional_network_identifier.profile_url',
               'experience.employment_details.current',
               'experience.employment_details.past','education.schools'
             ),
             'filters',jsonb_build_object(),'limit',100,
             'sorts',jsonb_build_array(jsonb_build_object(
               'field','crustdata_person_id','order','asc'
             ))
           ),$6::uuid
         )`,
        [
          sourcingRunId,
          modernRoleId,
          modernExpectation.strategy.appliedVersionId,
          modernRoleBrainVersionId,
          modernCompanyBrainVersionId,
          modernMemberId,
        ],
      );
      await source.query(
        `insert into app.outbox_events(
           id,aggregate_type,aggregate_id,event_type,payload_json,
           payload_schema_version,idempotency_key,correlation_id,causation_id
         ) values(
           $1::uuid,'sourcing_run',$2::uuid,
           'provena/sourcing-run.execute.requested.v1',
           jsonb_build_object(
             'schemaVersion',1,'recordId',$2::uuid,
             'outboxEventId',$1::uuid,'companyId',$3::uuid,
             'roleId',$4::uuid,'candidacyId',null,
             'correlationId',$5::uuid,'causationId',null
           ),1,$6::text,$5::uuid,null
         )`,
        [
          sourcingOutboxEventId,
          sourcingRunId,
          modernCompanyId,
          modernRoleId,
          sourcingCorrelationId,
          `sourcing:run:${sourcingRunId}:generation:1:initial`,
        ],
      );
      await source.query(
        `insert into app.job_runs(
           id,job_type,workload_lane,subject_type,subject_id,status,
           attempt_number,idempotency_key,input_json,correlation_id,
           trigger_kind,workflow_outbox_event_id
         ) values(
           $1::uuid,'execute-sourcing-run-v1','bulk','sourcing_run',$2::uuid,
           'pending',1,$3::text,jsonb_build_object(
             'companyId',$4::uuid,'roleId',$5::uuid,'sourcingRunId',$2::uuid
           ),$6::uuid,'sourcing_run_initial',$7::uuid
         )`,
        [
          sourcingJobId,
          sourcingRunId,
          `sourcing.run:${sourcingRunId}:generation:1`,
          modernCompanyId,
          modernRoleId,
          sourcingCorrelationId,
          sourcingOutboxEventId,
        ],
      );
      await source.query(
        `with documents as materialized (
           select
             jsonb_build_object(
               'schemaVersion',1,'provider','crust',
               'fixtureKind','backup_recovery'
             ) as capability_context,
             jsonb_build_object(
               'schemaVersion',2,'apiVersion','2025-11-01',
               'fixtureKind','backup_recovery'
             ) as search_admission_proof,
             '[]'::jsonb as indexed_value_checks,
             jsonb_build_object() as filters,
             jsonb_build_object(
               'apiVersion','2025-11-01',
               'fields',jsonb_build_array(
                 'crustdata_person_id','basic_profile.name',
                 'basic_profile.headline','basic_profile.current_title',
                 'basic_profile.location',
                 'professional_network.profile_picture_permalink',
                 'social_handles.professional_network_identifier.profile_url',
                 'experience.employment_details.current',
                 'experience.employment_details.past','education.schools'
               )
             ) as projection,
             jsonb_build_object(
               'excludedLinkedInProfileUrls',jsonb_build_array(),
               'schemaVersion',1
             ) as exclusions,
             jsonb_build_object(
               'fields',jsonb_build_array(
                 'crustdata_person_id','basic_profile.name',
                 'basic_profile.headline','basic_profile.current_title',
                 'basic_profile.location',
                 'professional_network.profile_picture_permalink',
                 'social_handles.professional_network_identifier.profile_url',
                 'experience.employment_details.current',
                 'experience.employment_details.past','education.schools'
               ),
               'filters',jsonb_build_object(),'limit',100,
               'sorts',jsonb_build_array(jsonb_build_object(
                 'field','crustdata_person_id','order','asc'
               ))
             ) as request
         )
         insert into app.sourcing_run_jobs(
           job_run_id,sourcing_run_id,role_id,company_id,strategy_id,
           strategy_version_id,strategy_approval_id,strategy_content_checksum,
           strategy_grounding_checksum,strategy_root_lock_version,
           role_brain_id,role_brain_version_id,role_brain_content_checksum,
           role_brain_lock_version,company_brain_id,company_brain_version_id,
           company_brain_content_checksum,company_brain_lock_version,
           requester_member_id,initial_outbox_event_id,request_schema_version,
           sourcing_contract_version,run_policy_version,scoring_policy_version,
           thresholds_version,search_cost_policy_version,as_of_date_utc,
           api_version,compiler_id,filters_schema_version,
           criteria_schema_version,mapping_contract_id,filter_hash,
           request_hash,projection_hash,exclusion_hash,exclusion_count,
           provider_exclusion_maximum,serialized_request_bytes,
           capability_context_schema_version,capability_context_json,
           capability_context_checksum,search_admission_proof_json,
           search_admission_proof_checksum,indexed_value_checks_json,
           indexed_value_checks_checksum,scoring_cost_policy_id,
           scoring_maximum_milli_credits,initial_search_credit_ceiling_milli,
           authorized_search_credit_ceiling_milli,
           automatic_replacement_requests,member_replacement_requests_maximum,
           work_generation
         )
         select
           $1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7::uuid,
           $8::text,$9::text,$10::bigint,$11::uuid,$12::uuid,
           $13::text,$14::bigint,$15::uuid,$16::uuid,$17::text,$18::bigint,
           $19::uuid,$20::uuid,1,1,1,1,1,1,'2026-09-08'::date,
           '2025-11-01','strategy-crustdata-compiler-v2',2,1,
           'crust-person-search-2025-11-01.strategy-filters-v2',
           private.strategy_sha256(private.strategy_canonical_json(filters)),
           private.strategy_sha256(private.strategy_canonical_json(request)),
           private.strategy_sha256(private.strategy_canonical_json(projection)),
           private.strategy_sha256(private.strategy_canonical_json(exclusions)),
           0,5000,pg_catalog.octet_length(request::text),1,
           capability_context,
           private.strategy_sha256(
             private.strategy_canonical_json(capability_context)
           ),
           search_admission_proof,
           private.strategy_sha256(
             private.strategy_canonical_json(search_admission_proof)
           ),
           indexed_value_checks,
           private.strategy_sha256(
             private.strategy_canonical_json(indexed_value_checks)
           ),
           'synthetic-backup-scoring-v1',42000,100000,100000,0,1,1
         from documents`,
        [
          sourcingJobId,
          sourcingRunId,
          modernRoleId,
          modernCompanyId,
          modernStrategyId,
          modernExpectation.strategy.appliedVersionId,
          modernExpectation.strategy.approvalId,
          modernExpectation.strategy.appliedContentChecksum,
          modernExpectation.strategy.appliedGroundingChecksum,
          modernExpectation.strategy.rootLockVersion,
          modernRoleBrainId,
          modernRoleBrainVersionId,
          modernExpectation.roleBrain.contentChecksum,
          modernExpectation.roleBrain.lockVersion,
          modernCompanyBrainId,
          modernCompanyBrainVersionId,
          modernExpectation.companyBrain.contentChecksum,
          modernExpectation.companyBrain.lockVersion,
          modernMemberId,
          sourcingOutboxEventId,
        ],
      );
      await source.query(
        `insert into app.sourcing_provider_attempts(
           id,provider_connection_id,endpoint,work_kind,work_id,sourcing_run_id,
           generation,attempt_number,idempotency_key,request_hash,request_cardinality,
           max_credits_milli,state,claim_token,permit_id,lease_expires_at,
           possible_dispatch_at,completed_at,usage_outcome,error_code
         ) values(
           $1::uuid,$2::uuid,'search','sourcing_run',$3::uuid,$3::uuid,
           1,1,$4,repeat('d',64),1,1000,'unknown',$5::uuid,$6::uuid,
           clock_timestamp()+interval '1 day',clock_timestamp(),clock_timestamp(),
           'unknown','provider_unavailable'
         )`,
        [
          sourcingAttemptId,
          enrichmentFixture.providerId,
          sourcingRunId,
          `recovery-smoke:${sourcingAttemptId}`,
          sourcingClaimToken,
          sourcingPermitId,
        ],
      );
      await source.query(
        `insert into app.sourcing_endpoint_call_gates(
           endpoint,permit_id,attempt_id,work_id,generation,claim_token,
           acquired_at,expires_at,next_allowed_at
         ) values(
           'search',$1::uuid,$2::uuid,$3::uuid,1,$4::uuid,
           clock_timestamp(),clock_timestamp()+interval '1 day',
           clock_timestamp()+interval '1 day'
         )`,
        [
          sourcingPermitId,
          sourcingAttemptId,
          sourcingRunId,
          sourcingClaimToken,
        ],
      );
      const searchFixture = sourcingSearchRecoveryFixture({
        claimToken: sourcingClaimToken,
        jobRunId: sourcingJobId,
        memberId: modernMemberId,
        personId: enrichmentFixture.personId,
        permitId: sourcingPermitId,
        providerAttemptId: sourcingAttemptId,
        providerConnectionId: enrichmentFixture.providerId,
        sourcingRunId,
      });
      sourcingSearchExpectation = await seedSourcingSearchRecoveryFixture(
        source,
        searchFixture,
      );
      await source.query("set constraints all immediate");
      await source.query("commit");
      enrichmentExpectation = expected;
    } catch (error) {
      await source.query("rollback");
      throw error;
    }

    const owner = statSync(root);
    const environmentPath = path.join(root, "pg-dump.env");
    writeFileSync(
      environmentPath,
      "PGAPPNAME=provena_backup_recovery_smoke_dump\nPGCONNECT_TIMEOUT=10\nPGPASSWORD=postgres\nPGSSLMODE=disable\n",
      { encoding: "utf8", flag: "wx", mode: 0o600 },
    );
    try {
      checkedDocker(["pull", postgresDumpImage]);
      checkedDocker([
        "run",
        "--rm",
        "--user",
        `${owner.uid}:${owner.gid}`,
        "--network",
        localSupabaseIdentity.networkId,
        "--env-file",
        environmentPath,
        "--volume",
        `${root}:/backup`,
        postgresDumpImage,
        "pg_dump",
        "--host",
        `supabase_db_${localSupabaseIdentity.projectId}`,
        "--port",
        "5432",
        "--username",
        "supabase_admin",
        "--role",
        "provena_backup",
        "--dbname",
        "postgres",
        "--format",
        "custom",
        "--data-only",
        "--schema",
        "app",
        "--enable-row-security",
        "--no-owner",
        "--no-privileges",
        ...database.excludedTables.flatMap((table) => [
          "--exclude-table",
          table,
        ]),
        "--file",
        "/backup/database/app-data.dump",
      ]);
    } finally {
      unlinkSync(environmentPath);
    }

    const archive = await createBackupFileRecord(
      root,
      "database/app-data.dump",
    );
    const boundUsers = await source.query<{
      readonly auth_user_id: string;
    }>(
      `select member.auth_user_id::text as auth_user_id
       from app.members as member
       where member.auth_user_id is not null
       order by member.auth_user_id`,
    );
    await writeBoundAuthUserIds(
      root,
      boundUsers.rows.map(({ auth_user_id }) => auth_user_id),
    );
    const boundAuthUsers = await createBackupFileRecord(
      root,
      "database/bound-auth-user-ids.json",
    );
    await writeProductionBackupManifest(root, {
      appVersion: "0".repeat(40),
      backupId: "2026-08-28/1-1",
      createdAt: "2026-08-28T00:00:00.000Z",
      database: {
        archivePath: "database/app-data.dump",
        boundAuthUserIdsPath: "database/bound-auth-user-ids.json",
        excludedTables: database.excludedTables,
        exportedTables: database.exportedTables,
      },
      files: [archive, boundAuthUsers].sort((left, right) =>
        left.path.localeCompare(right.path, "en"),
      ),
      formatVersion: 2,
      projectRef: "abcdefghijklmnopqrst",
      schema: {
        currentRevision: MAX_SCHEMA_REVISION,
        minimumRuntimeRevision: MINIMUM_RUNTIME_SCHEMA_REVISION,
      },
      storageBuckets: classification.storageBuckets.map((bucket) => ({
        disposition: bucket.disposition,
        name: bucket.name,
        objects: [],
      })),
    });
    const manifest = await verifyProductionBackupBundle(root);
    const summary = await restoreProductionBackupLocally(
      root,
      manifest,
      runner,
      {
        legacyStrategyApproval: {
          approvedByMemberId: syntheticMemberId,
          id: syntheticStrategyApprovalId,
          strategyId: syntheticStrategyId,
          strategyVersionId: syntheticStrategyVersionId,
        },
        strategySubmissionBucket: {
          id: syntheticBucketId,
          submissionCount: 3,
          submissionPolicyId: strategySubmissionPolicyId,
        },
        modernStrategy: modernExpectation,
        enrichment: enrichmentExpectation,
        sourcingSearch: sourcingSearchExpectation,
      },
    );
    const restoredFixtureCountsAreExact = Object.entries(
      fixtureRowIncrements,
    ).every(
      ([table, increment]) =>
        summary.databaseRows[table] ===
        (BigInt(initialRows[table] ?? "invalid") + increment).toString(),
    );
    if (
      JSON.stringify(Object.keys(summary.databaseRows)) !==
        JSON.stringify(database.exportedTables) ||
      summary.storageFiles !== 0 ||
      !restoredFixtureCountsAreExact ||
      (await recoveryDatabaseCount(source)) !== initialRecoveryDatabases
    ) {
      fail();
    }

    writeFileSync(path.join(root, "database", "app-data.dump"), "invalid");
    let failedRestore = false;
    try {
      await restoreProductionBackupLocally(root, manifest, runner);
    } catch {
      failedRestore = true;
    }
    if (
      !failedRestore ||
      (await recoveryDatabaseCount(source)) !== initialRecoveryDatabases
    ) {
      fail();
    }
  } finally {
    try {
      if (sourceConnected) {
        try {
          await source.query("begin");
          try {
            await source.query(
              "set local session_replication_role = 'replica'",
            );
            if (sourcingSearchExpectation !== undefined)
              await cleanSourcingSearchRecoveryFixture(
                source,
                sourcingSearchExpectation.fixture,
              );
            await source.query(
              "delete from app.sourcing_endpoint_call_gates where attempt_id=$1::uuid",
              [sourcingAttemptId],
            );
            await source.query(
              "delete from app.sourcing_provider_attempts where id=$1::uuid",
              [sourcingAttemptId],
            );
            await source.query(
              "delete from app.sourcing_run_jobs where sourcing_run_id=$1::uuid",
              [sourcingRunId],
            );
            await source.query("delete from app.job_runs where id=$1::uuid", [
              sourcingJobId,
            ]);
            await source.query(
              "delete from app.outbox_events where id=$1::uuid",
              [sourcingOutboxEventId],
            );
            await source.query(
              "delete from app.crust_token_rate_gate where singleton",
            );
            await source.query(
              "delete from app.sourcing_runs where id=$1::uuid",
              [sourcingRunId],
            );
            if (enrichmentExpectation !== undefined)
              await cleanEnrichmentRecoveryFixture(source, enrichmentFixture);
            await source.query(
              `delete from app.strategy_message_sources
               where strategy_agent_turn_id in (
                 select turn_row.job_run_id
                 from app.strategy_agent_turns turn_row
                 where turn_row.role_id=$1::uuid
               )`,
              [modernRoleId],
            );
            await source.query(
              "delete from app.strategy_change_proposals where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              "delete from app.strategy_messages where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              "delete from app.strategy_agent_turns where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              "delete from app.strategy_conversations where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              "delete from app.feedback_events where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              "delete from app.strategy_approvals where strategy_id=$1::uuid",
              [modernStrategyId],
            );
            await source.query(
              `delete from app.strategy_content_sources
               where strategy_version_id in (
                 select version_row.id from app.strategy_versions version_row
                 where version_row.strategy_id=$1::uuid
               )`,
              [modernStrategyId],
            );
            await source.query(
              `delete from app.strategy_criteria
               where strategy_version_id in (
                 select version_row.id from app.strategy_versions version_row
                 where version_row.strategy_id=$1::uuid
               )`,
              [modernStrategyId],
            );
            await source.query(
              "delete from app.strategy_versions where strategy_id=$1::uuid",
              [modernStrategyId],
            );
            await source.query(
              `delete from app.ai_run_sources
               where ai_run_id in (
                 select run_row.id from app.ai_runs run_row
                 join app.job_runs job_row on job_row.id=run_row.job_run_id
                 where job_row.subject_type='strategy'
                   and job_row.subject_id=$1::uuid
               )`,
              [modernStrategyId],
            );
            await source.query(
              `delete from app.ai_runs
               where job_run_id in (
                 select job_row.id from app.job_runs job_row
                 where job_row.subject_type='strategy'
                   and job_row.subject_id=$1::uuid
               )`,
              [modernStrategyId],
            );
            await source.query(
              "delete from app.strategy_generation_jobs where strategy_id=$1::uuid",
              [modernStrategyId],
            );
            await source.query(
              `delete from app.job_runs
               where subject_type='strategy' and subject_id=$1::uuid`,
              [modernStrategyId],
            );
            await source.query(
              `delete from app.outbox_events
               where aggregate_type='strategy' and aggregate_id=$1::uuid`,
              [modernStrategyId],
            );
            await source.query(
              `delete from app.strategy_ai_submission_buckets
               where member_id=$1::uuid and role_id=$2::uuid`,
              [modernMemberId, modernRoleId],
            );
            await source.query(
              `delete from app.idempotency_records
               where idempotency_key=any($1::text[])`,
              [
                [
                  generationIdempotencyKey,
                  agentIdempotencyKey,
                  confirmIdempotencyKey,
                  approvalIdempotencyKey,
                ],
              ],
            );
            await source.query(
              `delete from app.audit_events
               where member_id=$1::uuid or correlation_id=any($2::uuid[])`,
              [
                modernMemberId,
                [
                  modernRoleBrainApprovalCorrelationId,
                  generationCorrelationId,
                  agentCorrelationId,
                  confirmCorrelationId,
                  approvalCorrelationId,
                ],
              ],
            );
            await source.query("delete from app.strategies where id=$1::uuid", [
              modernStrategyId,
            ]);
            // Approving the Role Brain above asks for the Role's first
            // sequence, and that request creates the campaign it drafts into
            // along with its draft, AI run, job run and outbox row. None of it
            // existed when this teardown was written, and all of it stands
            // between the Role and its own delete.
            await source.query(
              `delete from app.outbox_events
               where id in (
                 select job_row.workflow_outbox_event_id
                 from app.campaign_copy_drafts as draft_row
                 join app.job_runs as job_row on job_row.id = draft_row.job_run_id
                 where draft_row.role_id = $1::uuid
               )`,
              [modernRoleId],
            );
            const draftedRuns = await source.query<{
              readonly ai_run_id: string;
              readonly job_run_id: string;
            }>(
              `delete from app.campaign_copy_drafts
               where role_id = $1::uuid
               returning ai_run_id, job_run_id`,
              [modernRoleId],
            );
            for (const run of draftedRuns.rows) {
              // Referential triggers are off here, so children have to go
              // first by hand: an orphaned source row survives the delete and
              // then fails the next restore rather than this teardown.
              await source.query(
                "delete from app.ai_run_sources where ai_run_id=$1::uuid",
                [run.ai_run_id],
              );
              await source.query("delete from app.ai_runs where id=$1::uuid", [
                run.ai_run_id,
              ]);
              await source.query("delete from app.job_runs where id=$1::uuid", [
                run.job_run_id,
              ]);
            }
            await source.query(
              "delete from app.campaigns where role_id=$1::uuid",
              [modernRoleId],
            );
            await source.query(
              `delete from app.role_brain_approvals
               where role_brain_version_id=$1::uuid`,
              [modernRoleBrainVersionId],
            );
            await source.query(
              "delete from app.role_brain_items where id=$1::uuid",
              [modernRoleBrainItemId],
            );
            await source.query(
              "delete from app.role_brain_versions where id=$1::uuid",
              [modernRoleBrainVersionId],
            );
            await source.query(
              "delete from app.role_brains where id=$1::uuid",
              [modernRoleBrainId],
            );
            await source.query(
              "delete from app.company_brain_items where id=$1::uuid",
              [modernCompanyBrainItemId],
            );
            await source.query(
              "delete from app.company_brain_versions where id=$1::uuid",
              [modernCompanyBrainVersionId],
            );
            await source.query(
              "delete from app.company_brains where id=$1::uuid",
              [modernCompanyBrainId],
            );
            await source.query(
              `update app.ai_prompt_versions set activated_at=null
               where id=any($1::uuid[])`,
              [[strategyGenerationPromptId, strategyAgentPromptId]],
            );
            await source.query(
              "delete from app.strategy_ai_submission_buckets where id = $1::uuid",
              [syntheticBucketId],
            );
            await source.query(
              "delete from app.strategy_approvals where id = $1::uuid",
              [syntheticStrategyApprovalId],
            );
            await source.query(
              "delete from app.strategy_versions where id = $1::uuid",
              [syntheticStrategyVersionId],
            );
            await source.query(
              "delete from app.strategies where id = $1::uuid",
              [syntheticStrategyId],
            );
            await source.query(
              "delete from app.role_brain_versions where id = $1::uuid",
              [syntheticRoleBrainVersionId],
            );
            await source.query(
              "delete from app.role_brains where id = $1::uuid",
              [syntheticRoleBrainId],
            );
            await source.query("set local session_replication_role = 'origin'");
            await source.query("delete from app.roles where id=$1::uuid", [
              modernRoleId,
            ]);
            await source.query("delete from app.companies where id=$1::uuid", [
              modernCompanyId,
            ]);
            await source.query("delete from app.members where id=$1::uuid", [
              modernMemberId,
            ]);
            await source.query("delete from app.roles where id = $1::uuid", [
              syntheticRoleId,
            ]);
            await source.query(
              "delete from app.companies where id = $1::uuid",
              [syntheticCompanyId],
            );
            await source.query("delete from app.members where id = $1::uuid", [
              syntheticMemberId,
            ]);
            await source.query("delete from auth.users where id = $1::uuid", [
              syntheticAuthUserId,
            ]);
            await source.query("delete from auth.users where id=$1::uuid", [
              modernAuthUserId,
            ]);
            await source.query("commit");
          } catch (error) {
            await source.query("rollback").catch(() => undefined);
            throw error;
          }
        } finally {
          try {
            if (snapshotLoginOwned) {
              await source.query("drop role if exists provena_backup_login");
            }
          } finally {
            await source.end();
          }
        }
      }
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  }
}

void runSmoke().then(() => {
  console.log("Local production backup recovery smoke test passed.");
});
