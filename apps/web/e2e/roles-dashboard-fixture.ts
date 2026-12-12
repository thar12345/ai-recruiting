import { createHash, randomUUID } from "node:crypto";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";

const fixtureFailureMessage = "Synthetic Roles dashboard fixture setup failed.";
const dayInMilliseconds = 86_400_000;

type RoleStatus = "active" | "archived" | "draft" | "paused";

export type StoredRoleFixture = Readonly<{
  companyName: string;
  companySlug: string;
  roleId: string;
  roleTitle: string;
}>;

export type RolesDashboardFixture = Readonly<{
  activeRoleId: string;
  activeRoleTitle: string;
  archivedRoleId: string;
  archivedRoleTitle: string;
  companyId: string;
  companyName: string;
  companySlug: string;
  companyTimeZone: string;
  counts: Readonly<{ active: number; archived: number; draft: number }>;
  draftRoleId: string;
  draftRoleTitle: string;
  health: Readonly<{
    approvedThisWeek: number;
    oldestPendingBusinessDays: number;
    pendingCount: number;
    totalSubmitted: number;
    weeklyTarget: number;
  }>;
  pausedRoleId: string;
  pausedRoleTitle: string;
}>;

export type RoleBrainReviewFixture = Readonly<{
  itemId: string;
  lineId: string;
  transcriptId: string;
  versionId: string;
}>;

export type RoleBrainWeeklyDiffFixture = Readonly<{
  baseVersionId: string;
  changeSetId: string;
  transcriptId: string;
}>;

type RoleBrainWeeklyDiffFixtureState =
  "failed" | "no_changes" | "reviewable" | "stale";

export type CreatedDraftRoleEvidence = Readonly<{
  audit: Readonly<{
    action: string;
    actorKind: string;
    afterJson: unknown;
    beforeJson: unknown;
    correlationId: string;
    memberId: string;
    resourceId: string;
    resourceType: string;
  }>;
  brain: Readonly<{
    currentVersionId: string | null;
    id: string;
    latestApprovedVersionId: string | null;
    roleId: string;
  }>;
  company: Readonly<{
    id: string;
    timeZone: string;
  }>;
  idempotency: Readonly<{
    completedAt: Date | null;
    idempotencyKey: string;
    requestHash: string;
    resourceId: string | null;
    resourceType: string | null;
    responseJson: unknown;
    scope: string;
    status: string;
  }>;
  jobDescription: Readonly<{
    contentChecksum: string;
    createdByMemberId: string;
    effectiveText: string;
    extractedText: string | null;
    fetchStatus: string;
    fetchedAt: Date;
    id: string;
    pastedText: string | null;
    roleId: string;
    sourceKind: string;
    sourceUrl: string | null;
    versionNumber: number;
  }> | null;
  role: Readonly<{
    assignedMemberId: string;
    companyId: string;
    createdByMemberId: string;
    currentJobDescriptionId: string | null;
    hiringManagerEmail: string | null;
    hiringManagerName: string | null;
    id: string;
    schedulingUrl: string | null;
    status: string;
    timeZone: string;
    title: string;
    weeklyApprovalTarget: number;
  }>;
  target: Readonly<{
    actorMemberId: string;
    newTarget: number;
    oldTarget: number | null;
    reason: string | null;
    roleId: string;
    sequenceNumber: number;
  }>;
}>;

export type RoleIntakeArtifactCounts = Readonly<{
  auditEvents: number;
  idempotencyRecords: number;
  jobDescriptions: number;
  roleBrains: number;
  roles: number;
  targetEvents: number;
}>;

export type InlineCompanyDraftEvidence = Readonly<{
  company: Readonly<{
    id: string;
    name: string;
    primaryDomain: string | null;
    slug: string;
  }>;
  companyBrain: Readonly<{
    companyId: string;
    currentVersionId: string | null;
    id: string;
  }>;
  companyBrainJob: Readonly<{
    correlationId: string;
    id: string;
    inputJson: unknown;
    jobType: string;
    status: string;
    subjectId: string;
    subjectType: string;
    workloadLane: string;
  }>;
  counts: Readonly<{
    companies: number;
    companyBrains: number;
    companyBrainJobs: number;
    outboxEvents: number;
    roleBrains: number;
    roles: number;
    targetEvents: number;
  }>;
  outbox: Readonly<{
    aggregateId: string;
    aggregateType: string;
    correlationId: string;
    eventType: string;
    id: string;
    payloadJson: unknown;
    payloadSchemaVersion: number;
    status: string;
  }>;
  role: Readonly<{
    companyId: string;
    id: string;
  }>;
  roleBrain: Readonly<{
    id: string;
    roleId: string;
  }>;
}>;

type DashboardActor = Readonly<{
  authUserId: string;
  memberId: string;
}>;

type DashboardReadRow = Readonly<{
  active_count: string;
  approved_this_week: string | null;
  archived_count: string;
  draft_count: string;
  oldest_pending_business_days: number | null;
  pending_count: string | null;
  role_id: string | null;
  total_submitted: string | null;
  weekly_target: number | null;
}>;

type CreatedDraftRoleRow = Readonly<{
  assigned_member_id: string;
  audit_action: string;
  audit_actor_kind: string;
  audit_after_json: unknown;
  audit_before_json: unknown;
  audit_correlation_id: string;
  audit_member_id: string;
  audit_resource_id: string;
  audit_resource_type: string;
  brain_current_version_id: string | null;
  brain_id: string;
  brain_latest_approved_version_id: string | null;
  brain_role_id: string;
  company_id: string;
  company_time_zone: string;
  created_by_member_id: string;
  current_job_description_id: string | null;
  hiring_manager_email: string | null;
  hiring_manager_name: string | null;
  idempotency_completed_at: Date | null;
  idempotency_key: string;
  idempotency_request_hash: string;
  idempotency_resource_id: string | null;
  idempotency_resource_type: string | null;
  idempotency_response_json: unknown;
  idempotency_scope: string;
  idempotency_status: string;
  jd_content_checksum: string | null;
  jd_created_by_member_id: string | null;
  jd_effective_text: string | null;
  jd_extracted_text: string | null;
  jd_fetch_status: string | null;
  jd_fetched_at: Date | null;
  jd_id: string | null;
  jd_pasted_text: string | null;
  jd_role_id: string | null;
  jd_source_kind: string | null;
  jd_source_url: string | null;
  jd_version_number: number | null;
  role_id: string;
  role_status: string;
  role_time_zone: string;
  role_title: string;
  scheduling_url: string | null;
  target_actor_member_id: string;
  target_new_target: number;
  target_old_target: number | null;
  target_reason: string | null;
  target_role_id: string;
  target_sequence_number: string;
  weekly_approval_target: number;
}>;

type RoleIntakeArtifactCountRow = Readonly<{
  audit_event_count: string;
  idempotency_record_count: string;
  job_description_count: string;
  role_brain_count: string;
  role_count: string;
  target_event_count: string;
}>;

type InlineCompanyDraftEvidenceRow = Readonly<{
  company_brain_company_id: string;
  company_brain_count: string;
  company_brain_current_version_id: string | null;
  company_brain_id: string;
  company_brain_job_correlation_id: string;
  company_brain_job_count: string;
  company_brain_job_id: string;
  company_brain_job_input_json: unknown;
  company_brain_job_status: string;
  company_brain_job_subject_id: string;
  company_brain_job_subject_type: string;
  company_brain_job_type: string;
  company_brain_job_workload_lane: string;
  company_count: string;
  company_id: string;
  company_name: string;
  company_primary_domain: string | null;
  company_slug: string;
  outbox_aggregate_id: string;
  outbox_aggregate_type: string;
  outbox_correlation_id: string;
  outbox_event_count: string;
  outbox_event_id: string;
  outbox_event_type: string;
  outbox_payload_json: unknown;
  outbox_payload_schema_version: number;
  outbox_status: string;
  role_brain_count: string;
  role_brain_id: string;
  role_brain_role_id: string;
  role_company_id: string;
  role_count: string;
  role_id: string;
  target_event_count: string;
}>;

function fail(cause: unknown): never {
  throw new Error(fixtureFailureMessage, { cause });
}

function createdJobDescription(
  row: CreatedDraftRoleRow,
): CreatedDraftRoleEvidence["jobDescription"] {
  if (
    row.jd_id === null &&
    row.jd_role_id === null &&
    row.jd_version_number === null &&
    row.jd_source_kind === null &&
    row.jd_source_url === null &&
    row.jd_pasted_text === null &&
    row.jd_extracted_text === null &&
    row.jd_effective_text === null &&
    row.jd_fetch_status === null &&
    row.jd_fetched_at === null &&
    row.jd_content_checksum === null &&
    row.jd_created_by_member_id === null
  ) {
    return null;
  }
  if (
    row.jd_id === null ||
    row.jd_role_id === null ||
    row.jd_version_number === null ||
    row.jd_source_kind === null ||
    row.jd_effective_text === null ||
    row.jd_fetch_status === null ||
    row.jd_fetched_at === null ||
    row.jd_content_checksum === null ||
    row.jd_created_by_member_id === null
  ) {
    fail("incomplete Job Description evidence");
  }
  if (
    (row.jd_source_kind === "pasted_text" &&
      (row.jd_pasted_text === null ||
        row.jd_source_url !== null ||
        row.jd_extracted_text !== null)) ||
    (row.jd_source_kind === "url" &&
      (row.jd_pasted_text !== null ||
        row.jd_source_url === null ||
        row.jd_extracted_text === null)) ||
    (row.jd_source_kind !== "pasted_text" && row.jd_source_kind !== "url")
  ) {
    fail("invalid Job Description provenance evidence");
  }

  return Object.freeze({
    contentChecksum: row.jd_content_checksum,
    createdByMemberId: row.jd_created_by_member_id,
    effectiveText: row.jd_effective_text,
    extractedText: row.jd_extracted_text,
    fetchStatus: row.jd_fetch_status,
    fetchedAt: row.jd_fetched_at,
    id: row.jd_id,
    pastedText: row.jd_pasted_text,
    roleId: row.jd_role_id,
    sourceKind: row.jd_source_kind,
    sourceUrl: row.jd_source_url,
    versionNumber: row.jd_version_number,
  });
}

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * dayInMilliseconds);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function createRoleBrainReviewFixture(
  input: Readonly<{ memberId: string; roleId: string }>,
): Promise<RoleBrainReviewFixture> {
  const transcriptId = randomUUID();
  const lineIds = [randomUUID(), randomUUID()] as const;
  const versionId = randomUUID();
  const itemIds = [randomUUID(), randomUUID()] as const;
  const transcriptLines = [
    "Synthetic manager: Distributed systems experience is required.",
    "Synthetic manager: Go experience is preferred.",
  ] as const;
  const transcriptText = transcriptLines.join("\n");
  const coverage = Object.fromEntries(
    [
      "must_have",
      "nice_to_have",
      "anti_pattern",
      "target_company",
      "target_background",
      "salary_band",
      "location_rule",
      "seniority",
      "selling_point",
    ].map((section) => [
      section,
      section === "must_have" || section === "nice_to_have"
        ? "covered"
        : "not_covered",
    ]),
  );

  try {
    await withOwnerClient("provena_e2e_role_brain_review", async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        const brain = await owner.query<{ id: string }>(
          `select brain_row.id::text as id
           from app.role_brains as brain_row
           where brain_row.role_id = $1::uuid`,
          [input.roleId],
        );
        const brainId = brain.rows[0]?.id;
        if (brainId === undefined) fail("Role Brain root was not found");

        await owner.query(
          `insert into app.intake_transcripts (
             id, role_id, version_number, source_kind, raw_text, captured_at,
             content_checksum, created_by_member_id
           ) values (
             $1::uuid, $2::uuid, 1, 'granola_paste', $3::text,
             pg_catalog.transaction_timestamp(), $4::text, $5::uuid
           )`,
          [
            transcriptId,
            input.roleId,
            transcriptText,
            sha256(transcriptText),
            input.memberId,
          ],
        );
        for (const [index, line] of transcriptLines.entries()) {
          await owner.query(
            `insert into app.transcript_lines (
               id, transcript_id, line_number, text, content_checksum
             ) values ($1::uuid, $2::uuid, $3::integer, $4::text, $5::text)`,
            [lineIds[index], transcriptId, index + 1, line, sha256(line)],
          );
        }
        await owner.query(
          `insert into app.role_brain_versions (
             id, role_brain_id, version_number, source, schema_version,
             content_checksum, section_coverage_json, transcript_id
           ) values (
             $1::uuid, $2::uuid, 1, 'ai', 1, $3::text, $4::jsonb, $5::uuid
           )`,
          [
            versionId,
            brainId,
            sha256(JSON.stringify(coverage)),
            JSON.stringify(coverage),
            transcriptId,
          ],
        );
        await owner.query(
          `insert into app.role_brain_items (
             id, role_brain_version_id, stable_key, section, display_text,
             ordinal, origin_kind
           ) values
             ($1::uuid, $3::uuid, 'must_have:1', 'must_have',
              'Distributed systems experience', 0, 'ai_extracted'),
             ($2::uuid, $3::uuid, 'nice_to_have:1', 'nice_to_have',
              'Go experience', 0, 'ai_extracted')`,
          [itemIds[0], itemIds[1], versionId],
        );
        await owner.query(
          `insert into app.role_brain_item_evidence (
             role_brain_item_id, transcript_line_id, supporting_excerpt
           ) values
             ($1::uuid, $3::uuid, $5::text),
             ($2::uuid, $4::uuid, $6::text)`,
          [
            itemIds[0],
            itemIds[1],
            lineIds[0],
            lineIds[1],
            transcriptLines[0],
            transcriptLines[1],
          ],
        );
        await owner.query(
          `update app.role_brains
           set current_version_id = $2::uuid, lock_version = 1
           where id = $1::uuid`,
          [brainId, versionId],
        );
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    });
    return Object.freeze({
      itemId: itemIds[0],
      lineId: lineIds[0],
      transcriptId,
      versionId,
    });
  } catch (error) {
    fail(error);
  }
}

export async function createRoleBrainWeeklyDiffFixture(
  input: Readonly<{
    authUserId: string;
    memberId: string;
    roleId: string;
    state?: RoleBrainWeeklyDiffFixtureState;
  }>,
): Promise<RoleBrainWeeklyDiffFixture> {
  const base = await createRoleBrainReviewFixture(input);
  const approvalId = randomUUID();
  const transcriptId = randomUUID();
  const lineIds = [randomUUID(), randomUUID(), randomUUID()] as const;
  const lines = [
    "Distributed systems experience now includes data infrastructure.",
    "The Go preference is no longer needed.",
    "Flexible hours are a candidate selling point.",
  ] as const;
  const idempotencyKey = randomUUID();
  const correlationId = randomUUID();

  try {
    return await withOwnerClient(
      "provena_e2e_role_brain_weekly_diff",
      async (owner) => {
        await owner.query("begin");
        try {
          await owner.query("set local role provena_migrator");
          const brain = await owner.query<{ id: string }>(
            `select id::text from app.role_brains where role_id = $1::uuid`,
            [input.roleId],
          );
          const brainId = brain.rows[0]?.id;
          if (brainId === undefined) fail("Role Brain root was not found");

          await owner.query(
            `insert into app.role_brain_approvals (
               id, role_brain_version_id, approved_by_member_id, approved_at
             ) values (
               $1::uuid, $2::uuid, $3::uuid,
               pg_catalog.transaction_timestamp()
             )`,
            [approvalId, base.versionId, input.memberId],
          );
          await owner.query(
            `update app.role_brains
             set latest_approved_version_id = $2::uuid
             where id = $1::uuid`,
            [brainId, base.versionId],
          );
          const transcriptText = lines.join("\n");
          await owner.query(
            `insert into app.intake_transcripts (
               id, role_id, version_number, source_kind, raw_text, captured_at,
               content_checksum, created_by_member_id
             ) values (
               $1::uuid, $2::uuid, 2, 'granola_paste', $3::text,
               pg_catalog.transaction_timestamp(), $4::text, $5::uuid
             )`,
            [
              transcriptId,
              input.roleId,
              transcriptText,
              sha256(transcriptText),
              input.memberId,
            ],
          );
          for (const [index, line] of lines.entries()) {
            await owner.query(
              `insert into app.transcript_lines (
                 id, transcript_id, line_number, speaker_label, text,
                 content_checksum
               ) values (
                 $1::uuid, $2::uuid, $3::integer, 'Hiring manager',
                 $4::text, $5::text
               )`,
              [lineIds[index], transcriptId, index + 1, line, sha256(line)],
            );
          }

          const requested = await owner.query<{
            ai_run_id: string;
            change_set_id: string;
            job_id: string;
            outcome: string;
          }>(
            `select outcome, change_set_id::text, job_id::text, ai_run_id::text
             from private.request_role_brain_diff(
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
               1, $6::uuid, $7::uuid
             )`,
            [
              input.memberId,
              input.authUserId,
              input.roleId,
              transcriptId,
              base.versionId,
              idempotencyKey,
              correlationId,
            ],
          );
          const request = requested.rows[0];
          if (request?.outcome !== "created") {
            fail("weekly diff request was not created");
          }
          if (input.state === "stale") {
            const replacementVersionId = randomUUID();
            await owner.query(
              `insert into app.role_brain_versions (
                 id, role_brain_id, version_number, parent_version_id, source,
                 schema_version, content_checksum, section_coverage_json,
                 created_by_member_id
               )
               select $1::uuid, role_brain_id, 2, id, 'human_edit',
                 schema_version, pg_catalog.repeat('d', 64),
                 pg_catalog.jsonb_build_object(
                   'must_have', 'covered',
                   'nice_to_have', 'not_covered',
                   'anti_pattern', 'not_covered',
                   'target_company', 'not_covered',
                   'target_background', 'not_covered',
                   'salary_band', 'not_covered',
                   'location_rule', 'not_covered',
                   'seniority', 'not_covered',
                   'selling_point', 'not_covered'
                 ), $2::uuid
               from app.role_brain_versions where id = $3::uuid`,
              [replacementVersionId, input.memberId, base.versionId],
            );
            await owner.query(
              `insert into app.role_brain_items (
                 role_brain_version_id, stable_key, section, display_text,
                 ordinal, origin_kind, created_by_member_id,
                 evidence_exemption_reason
               ) values (
                 $1::uuid, 'must_have:replacement', 'must_have',
                 'Updated synthetic requirement', 0, 'human_authored',
                 $2::uuid, 'Synthetic obsolete-base fixture.'
               )`,
              [replacementVersionId, input.memberId],
            );
            await owner.query(
              `update app.role_brains
               set current_version_id = $1::uuid, lock_version = lock_version + 1
               where id = $2::uuid`,
              [replacementVersionId, brainId],
            );
            const stale = await owner.query<{ outcome: string }>(
              `select outcome from private.claim_role_brain_diff(
                 $1::uuid, $2::uuid, 120::integer
               )`,
              [request.job_id, randomUUID()],
            );
            if (stale.rows[0]?.outcome !== "stale") {
              fail("obsolete-base weekly diff was not terminalized");
            }
            await owner.query("commit");
            return Object.freeze({
              baseVersionId: base.versionId,
              changeSetId: request.change_set_id,
              transcriptId,
            });
          }
          const claimToken = randomUUID();
          const claimed = await owner.query<{ outcome: string }>(
            `select outcome from private.claim_role_brain_diff(
               $1::uuid, $2::uuid, 120::integer
             )`,
            [request.job_id, claimToken],
          );
          if (claimed.rows[0]?.outcome !== "claimed") {
            fail("weekly diff request was not claimed");
          }
          if (input.state === "failed") {
            const failed = await owner.query<{ outcome: string }>(
              `select outcome from private.fail_role_brain_diff(
                 $1::uuid, $2::uuid, $3::uuid, $4::uuid,
                 'provider_rate_limited', false
               )`,
              [
                request.job_id,
                request.ai_run_id,
                request.change_set_id,
                claimToken,
              ],
            );
            if (failed.rows[0]?.outcome !== "failed") {
              fail("weekly diff request did not enter the failed state");
            }
            await owner.query("commit");
            return Object.freeze({
              baseVersionId: base.versionId,
              changeSetId: request.change_set_id,
              transcriptId,
            });
          }
          const proposals =
            input.state === "no_changes"
              ? []
              : [
                  {
                    beforeDisplayText: "Distributed systems experience",
                    evidence: [
                      { excerpt: lines[0], lineId: lineIds[0], lineNumber: 1 },
                    ],
                    operation: "change",
                    ordinal: 0,
                    proposedDisplayText:
                      "Distributed systems and data infrastructure experience",
                    resultStableKey: "must_have:1",
                    section: "must_have",
                    targetStableKey: "must_have:1",
                  },
                  {
                    beforeDisplayText: "Go experience",
                    evidence: [
                      { excerpt: lines[1], lineId: lineIds[1], lineNumber: 2 },
                    ],
                    operation: "remove",
                    ordinal: 1,
                    proposedDisplayText: null,
                    resultStableKey: "nice_to_have:1",
                    section: "nice_to_have",
                    targetStableKey: "nice_to_have:1",
                  },
                  {
                    beforeDisplayText: null,
                    evidence: [
                      { excerpt: lines[2], lineId: lineIds[2], lineNumber: 3 },
                    ],
                    operation: "add",
                    ordinal: 2,
                    proposedDisplayText: "Flexible hours",
                    resultStableKey: `selling_point:weekly:${request.change_set_id}:3`,
                    section: "selling_point",
                    targetStableKey: null,
                  },
                ];
          const completed = await owner.query<{ outcome: string }>(
            `select outcome from private.complete_role_brain_diff(
               $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
               '{"proposals":[]}'::jsonb, $6::jsonb, 10, 5, 0
             )`,
            [
              request.job_id,
              request.ai_run_id,
              request.change_set_id,
              claimToken,
              transcriptId,
              JSON.stringify(proposals),
            ],
          );
          if (completed.rows[0]?.outcome !== "completed") {
            fail("weekly diff request was not completed");
          }
          await owner.query("commit");
          return Object.freeze({
            baseVersionId: base.versionId,
            changeSetId: request.change_set_id,
            transcriptId,
          });
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }
      },
    );
  } catch (error) {
    fail(error);
  }
}

async function withOwnerClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

async function withWebClient<T>(
  applicationName: string,
  operation: (client: Client) => Promise<T>,
): Promise<T> {
  const client = new Client({
    application_name: applicationName,
    connectionString: localWebDatabaseUrl,
    connectionTimeoutMillis: 10_000,
    query_timeout: 10_000,
  });

  try {
    await client.connect();
    return await operation(client);
  } finally {
    await client.end().catch(() => undefined);
  }
}

export type RoleHiringManagerEvidence = Readonly<{
  auditChangedFields: readonly (readonly string[])[];
  email: string | null;
  name: string | null;
}>;

/** The stored hiring manager pair and the field lists its edits audited. */
export async function readRoleHiringManagerEvidence(
  roleId: string,
): Promise<RoleHiringManagerEvidence> {
  try {
    return await withOwnerClient(
      "provena_e2e_role_hiring_manager_read",
      async (owner) => {
        const role = await owner.query<{
          email: string | null;
          name: string | null;
        }>(
          `select role_row.hiring_manager_name as name,
                  role_row.hiring_manager_email::text as email
           from app.roles as role_row
           where role_row.id = $1::uuid`,
          [roleId],
        );
        const audits = await owner.query<{ changed_fields: string[] }>(
          `select array(
                    select pg_catalog.jsonb_array_elements_text(
                      audit.after_json -> 'changedFields'))::text[]
                    as changed_fields
           from app.audit_events as audit
           where audit.action = 'role.hiring_manager_updated'
             and audit.resource_id = $1::uuid
           order by audit.recorded_at, audit.id`,
          [roleId],
        );
        const stored = role.rows[0];
        if (role.rows.length !== 1 || stored === undefined) {
          throw new Error("The synthetic Role is missing.");
        }
        return Object.freeze({
          auditChangedFields: audits.rows.map((row) => row.changed_fields),
          email: stored.email,
          name: stored.name,
        });
      },
    );
  } catch (error) {
    fail(error);
  }
}

export async function readCreatedDraftRoleEvidence(
  roleId: string,
): Promise<CreatedDraftRoleEvidence> {
  try {
    return await withOwnerClient(
      "provena_e2e_role_draft_verify",
      async (owner) => {
        await owner.query("begin transaction read only");
        try {
          await owner.query("set local role provena_migrator");
          const result = await owner.query<CreatedDraftRoleRow>(
            `select
               role_row.id::text as role_id,
               role_row.company_id::text as company_id,
               role_row.title as role_title,
               role_row.status::text as role_status,
               role_row.hiring_manager_name,
               role_row.hiring_manager_email::text as hiring_manager_email,
               role_row.scheduling_url,
               role_row.assigned_member_id::text as assigned_member_id,
               role_row.weekly_approval_target,
               role_row.time_zone as role_time_zone,
               role_row.created_by_member_id::text as created_by_member_id,
               role_row.current_job_description_id::text
                 as current_job_description_id,
               company_row.time_zone as company_time_zone,
               target_row.role_id::text as target_role_id,
               target_row.sequence_number::text as target_sequence_number,
               target_row.old_target as target_old_target,
               target_row.new_target as target_new_target,
               target_row.actor_member_id::text as target_actor_member_id,
               target_row.reason as target_reason,
               brain_row.id::text as brain_id,
               brain_row.role_id::text as brain_role_id,
               brain_row.current_version_id::text as brain_current_version_id,
               brain_row.latest_approved_version_id::text
                 as brain_latest_approved_version_id,
               jd_row.id::text as jd_id,
               jd_row.role_id::text as jd_role_id,
               jd_row.version_number as jd_version_number,
               jd_row.source_kind as jd_source_kind,
               jd_row.source_url as jd_source_url,
               jd_row.pasted_text as jd_pasted_text,
               jd_row.extracted_text as jd_extracted_text,
               jd_row.effective_text as jd_effective_text,
               jd_row.fetch_status::text as jd_fetch_status,
               jd_row.fetched_at as jd_fetched_at,
               jd_row.content_checksum as jd_content_checksum,
               jd_row.created_by_member_id::text as jd_created_by_member_id,
               audit_row.action as audit_action,
               audit_row.resource_type as audit_resource_type,
               audit_row.resource_id::text as audit_resource_id,
               audit_row.actor_kind::text as audit_actor_kind,
               audit_row.member_id::text as audit_member_id,
               audit_row.correlation_id::text as audit_correlation_id,
               audit_row.before_json as audit_before_json,
               audit_row.after_json as audit_after_json,
               idempotency_row.scope as idempotency_scope,
               idempotency_row.idempotency_key,
               idempotency_row.request_hash as idempotency_request_hash,
               idempotency_row.status as idempotency_status,
               idempotency_row.resource_type as idempotency_resource_type,
               idempotency_row.resource_id::text as idempotency_resource_id,
               idempotency_row.response_json as idempotency_response_json,
               idempotency_row.completed_at as idempotency_completed_at
             from app.roles as role_row
             join app.companies as company_row
               on company_row.id = role_row.company_id
             join app.role_target_events as target_row
               on target_row.role_id = role_row.id
              and target_row.sequence_number = 1
             join app.role_brains as brain_row
               on brain_row.role_id = role_row.id
             left join app.job_description_versions as jd_row
               on jd_row.id = role_row.current_job_description_id
              and jd_row.role_id = role_row.id
             join app.audit_events as audit_row
               on audit_row.resource_id = role_row.id
              and audit_row.resource_type = 'role'
              and audit_row.action = 'role.draft_created'
             join app.idempotency_records as idempotency_row
               on idempotency_row.resource_id = role_row.id
              and idempotency_row.scope = 'role.create_draft'
             where role_row.id = $1::uuid`,
            [roleId],
          );
          const row = result.rows[0];
          if (result.rows.length !== 1 || row === undefined) {
            fail("created Draft evidence was not unique");
          }
          const jobDescription = createdJobDescription(row);
          await owner.query("commit");

          return Object.freeze({
            audit: Object.freeze({
              action: row.audit_action,
              actorKind: row.audit_actor_kind,
              afterJson: row.audit_after_json,
              beforeJson: row.audit_before_json,
              correlationId: row.audit_correlation_id,
              memberId: row.audit_member_id,
              resourceId: row.audit_resource_id,
              resourceType: row.audit_resource_type,
            }),
            brain: Object.freeze({
              currentVersionId: row.brain_current_version_id,
              id: row.brain_id,
              latestApprovedVersionId: row.brain_latest_approved_version_id,
              roleId: row.brain_role_id,
            }),
            company: Object.freeze({
              id: row.company_id,
              timeZone: row.company_time_zone,
            }),
            idempotency: Object.freeze({
              completedAt: row.idempotency_completed_at,
              idempotencyKey: row.idempotency_key,
              requestHash: row.idempotency_request_hash,
              resourceId: row.idempotency_resource_id,
              resourceType: row.idempotency_resource_type,
              responseJson: row.idempotency_response_json,
              scope: row.idempotency_scope,
              status: row.idempotency_status,
            }),
            jobDescription,
            role: Object.freeze({
              assignedMemberId: row.assigned_member_id,
              companyId: row.company_id,
              createdByMemberId: row.created_by_member_id,
              currentJobDescriptionId: row.current_job_description_id,
              hiringManagerEmail: row.hiring_manager_email,
              hiringManagerName: row.hiring_manager_name,
              id: row.role_id,
              schedulingUrl: row.scheduling_url,
              status: row.role_status,
              timeZone: row.role_time_zone,
              title: row.role_title,
              weeklyApprovalTarget: row.weekly_approval_target,
            }),
            target: Object.freeze({
              actorMemberId: row.target_actor_member_id,
              newTarget: row.target_new_target,
              oldTarget: row.target_old_target,
              reason: row.target_reason,
              roleId: row.target_role_id,
              sequenceNumber: Number(row.target_sequence_number),
            }),
          });
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }
      },
    );
  } catch (error) {
    fail(error);
  }
}

export async function readInlineCompanyDraftEvidence(
  roleId: string,
): Promise<InlineCompanyDraftEvidence> {
  try {
    return await withOwnerClient(
      "provena_e2e_inline_company_draft_verify",
      async (owner) => {
        await owner.query("begin transaction read only");
        try {
          await owner.query("set local role provena_migrator");
          const result = await owner.query<InlineCompanyDraftEvidenceRow>(
            `select
               company_row.id::text as company_id,
               company_row.name as company_name,
               company_row.primary_domain::text as company_primary_domain,
               company_row.slug::text as company_slug,
               company_brain_row.id::text as company_brain_id,
               company_brain_row.company_id::text
                 as company_brain_company_id,
               company_brain_row.current_version_id::text
                 as company_brain_current_version_id,
               company_brain_job.id::text as company_brain_job_id,
               company_brain_job.job_type as company_brain_job_type,
               company_brain_job.workload_lane
                 as company_brain_job_workload_lane,
               company_brain_job.subject_type
                 as company_brain_job_subject_type,
               company_brain_job.subject_id::text
                 as company_brain_job_subject_id,
               company_brain_job.status::text as company_brain_job_status,
               company_brain_job.input_json as company_brain_job_input_json,
               company_brain_job.correlation_id::text
                 as company_brain_job_correlation_id,
               outbox_row.id::text as outbox_event_id,
               outbox_row.aggregate_type as outbox_aggregate_type,
               outbox_row.aggregate_id::text as outbox_aggregate_id,
               outbox_row.event_type as outbox_event_type,
               outbox_row.payload_json as outbox_payload_json,
               outbox_row.payload_schema_version
                 as outbox_payload_schema_version,
               outbox_row.correlation_id::text as outbox_correlation_id,
               outbox_row.status::text as outbox_status,
               role_row.id::text as role_id,
               role_row.company_id::text as role_company_id,
               role_brain_row.id::text as role_brain_id,
               role_brain_row.role_id::text as role_brain_role_id,
               (
                 select pg_catalog.count(*)::text
                 from app.companies as counted_company
                 where counted_company.id = company_row.id
               ) as company_count,
               (
                 select pg_catalog.count(*)::text
                 from app.company_brains as counted_company_brain
                 where counted_company_brain.company_id = company_row.id
               ) as company_brain_count,
               (
                 select pg_catalog.count(*)::text
                 from app.job_runs as counted_company_brain_job
                 where counted_company_brain_job.job_type
                     = 'generate-company-brain-v1'
                   and counted_company_brain_job.subject_type
                     = 'company_brain'
                   and counted_company_brain_job.subject_id
                     = company_brain_row.id
               ) as company_brain_job_count,
               (
                 select pg_catalog.count(*)::text
                 from app.outbox_events as counted_outbox
                 where counted_outbox.aggregate_type = 'company_brain'
                   and counted_outbox.aggregate_id = company_brain_row.id
                   and counted_outbox.event_type
                     = 'provena/company-brain.generate.requested.v1'
               ) as outbox_event_count,
               (
                 select pg_catalog.count(*)::text
                 from app.roles as counted_role
                 where counted_role.id = role_row.id
                   and counted_role.company_id = company_row.id
               ) as role_count,
               (
                 select pg_catalog.count(*)::text
                 from app.role_target_events as counted_target
                 where counted_target.role_id = role_row.id
               ) as target_event_count,
               (
                 select pg_catalog.count(*)::text
                 from app.role_brains as counted_role_brain
                 where counted_role_brain.role_id = role_row.id
               ) as role_brain_count
             from app.roles as role_row
             join app.companies as company_row
               on company_row.id = role_row.company_id
             join app.company_brains as company_brain_row
               on company_brain_row.company_id = company_row.id
             join app.job_runs as company_brain_job
               on company_brain_job.job_type = 'generate-company-brain-v1'
              and company_brain_job.subject_type = 'company_brain'
              and company_brain_job.subject_id = company_brain_row.id
             join app.outbox_events as outbox_row
               on outbox_row.aggregate_type = 'company_brain'
              and outbox_row.aggregate_id = company_brain_row.id
              and outbox_row.event_type
                = 'provena/company-brain.generate.requested.v1'
             join app.role_brains as role_brain_row
               on role_brain_row.role_id = role_row.id
             where role_row.id = $1::uuid`,
            [roleId],
          );
          const row = result.rows[0];
          if (result.rows.length !== 1 || row === undefined) {
            fail("inline Company Draft evidence was not unique");
          }
          await owner.query("commit");

          return Object.freeze({
            company: Object.freeze({
              id: row.company_id,
              name: row.company_name,
              primaryDomain: row.company_primary_domain,
              slug: row.company_slug,
            }),
            companyBrain: Object.freeze({
              companyId: row.company_brain_company_id,
              currentVersionId: row.company_brain_current_version_id,
              id: row.company_brain_id,
            }),
            companyBrainJob: Object.freeze({
              correlationId: row.company_brain_job_correlation_id,
              id: row.company_brain_job_id,
              inputJson: row.company_brain_job_input_json,
              jobType: row.company_brain_job_type,
              status: row.company_brain_job_status,
              subjectId: row.company_brain_job_subject_id,
              subjectType: row.company_brain_job_subject_type,
              workloadLane: row.company_brain_job_workload_lane,
            }),
            counts: Object.freeze({
              companies: Number(row.company_count),
              companyBrains: Number(row.company_brain_count),
              companyBrainJobs: Number(row.company_brain_job_count),
              outboxEvents: Number(row.outbox_event_count),
              roleBrains: Number(row.role_brain_count),
              roles: Number(row.role_count),
              targetEvents: Number(row.target_event_count),
            }),
            outbox: Object.freeze({
              aggregateId: row.outbox_aggregate_id,
              aggregateType: row.outbox_aggregate_type,
              correlationId: row.outbox_correlation_id,
              eventType: row.outbox_event_type,
              id: row.outbox_event_id,
              payloadJson: row.outbox_payload_json,
              payloadSchemaVersion: row.outbox_payload_schema_version,
              status: row.outbox_status,
            }),
            role: Object.freeze({
              companyId: row.role_company_id,
              id: row.role_id,
            }),
            roleBrain: Object.freeze({
              id: row.role_brain_id,
              roleId: row.role_brain_role_id,
            }),
          });
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }
      },
    );
  } catch (error) {
    fail(error);
  }
}

export async function readRoleIntakeArtifactCounts(input: {
  companyId: string;
  idempotencyKey: string;
  roleTitle: string;
}): Promise<RoleIntakeArtifactCounts> {
  try {
    return await withOwnerClient(
      "provena_e2e_role_draft_artifact_counts",
      async (owner) => {
        await owner.query("begin transaction read only");
        try {
          await owner.query("set local role provena_migrator");
          const result = await owner.query<RoleIntakeArtifactCountRow>(
            `select
               pg_catalog.count(distinct role_row.id)::text as role_count,
               pg_catalog.count(distinct target_row.id)::text
                 as target_event_count,
               pg_catalog.count(distinct brain_row.id)::text
                 as role_brain_count,
               pg_catalog.count(distinct jd_row.id)::text
                 as job_description_count,
               pg_catalog.count(distinct audit_row.id)::text
                 as audit_event_count,
               (
                 select pg_catalog.count(*)::text
                 from app.idempotency_records as idempotency_row
                 where idempotency_row.scope = 'role.create_draft'
                   and idempotency_row.idempotency_key = $3::text
               ) as idempotency_record_count
             from app.roles as role_row
             left join app.role_target_events as target_row
               on target_row.role_id = role_row.id
             left join app.role_brains as brain_row
               on brain_row.role_id = role_row.id
             left join app.job_description_versions as jd_row
               on jd_row.role_id = role_row.id
             left join app.audit_events as audit_row
               on audit_row.resource_type = 'role'
              and audit_row.resource_id = role_row.id
             where role_row.company_id = $1::uuid
               and role_row.title = $2::text`,
            [input.companyId, input.roleTitle, input.idempotencyKey],
          );
          const row = result.rows[0];
          if (result.rows.length !== 1 || row === undefined) {
            fail("Role intake artifact counts were not returned");
          }
          await owner.query("commit");
          return Object.freeze({
            auditEvents: Number(row.audit_event_count),
            idempotencyRecords: Number(row.idempotency_record_count),
            jobDescriptions: Number(row.job_description_count),
            roleBrains: Number(row.role_brain_count),
            roles: Number(row.role_count),
            targetEvents: Number(row.target_event_count),
          });
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }
      },
    );
  } catch (error) {
    fail(error);
  }
}

function roleLifecycleDates(status: RoleStatus): readonly (Date | null)[] {
  return [
    status === "archived" ? daysAgo(1) : null,
    status === "paused" ? daysAgo(1) : null,
  ];
}

async function insertRole(
  owner: Client,
  input: Readonly<{
    companyId: string;
    memberId: string;
    roleId: string;
    status: RoleStatus;
    title: string;
  }>,
): Promise<void> {
  const [archivedAt, pausedAt] = roleLifecycleDates(input.status);
  await owner.query(
    `insert into app.roles (
       id, company_id, title, status, assigned_member_id,
       weekly_approval_target, time_zone, created_by_member_id,
       archived_at, paused_at
     )
     values (
       $1::uuid, $2::uuid, $3::text, $4::app.role_status, $5::uuid,
       5, $6::text, $5::uuid, $7::timestamptz, $8::timestamptz
     )`,
    [
      input.roleId,
      input.companyId,
      input.title,
      input.status,
      input.memberId,
      input.status === "draft" ? null : "America/Toronto",
      archivedAt,
      pausedAt,
    ],
  );
  await owner.query(
    `insert into app.role_brains (id, role_id)
     values ($1::uuid, $2::uuid)`,
    [randomUUID(), input.roleId],
  );
}

export async function createStoredRoleFixture(
  memberId: string,
): Promise<StoredRoleFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const roleId = randomUUID();
  const companyName = `Stored Role ${suffix}`;
  const companySlug = `stored-role-${suffix}`;
  const roleTitle = `Test Role ${suffix}`;

  try {
    await withOwnerClient("provena_e2e_role_identity_create", async (owner) => {
      await owner.query("begin");
      try {
        await owner.query("set local role provena_migrator");
        await owner.query(
          `insert into app.companies (
             id, name, slug, time_zone, created_by_member_id
           )
           values ($1::uuid, $2::text, $3::extensions.citext, $4::text, $5::uuid)`,
          [companyId, companyName, companySlug, "America/Toronto", memberId],
        );
        await insertRole(owner, {
          companyId,
          memberId,
          roleId,
          status: "active",
          title: roleTitle,
        });
        await owner.query("commit");
      } catch (error) {
        await owner.query("rollback").catch(() => undefined);
        fail(error);
      }
    });
  } catch (error) {
    fail(error);
  }

  return Object.freeze({ companyName, companySlug, roleId, roleTitle });
}

type CandidateDefinition = Readonly<{
  finalState: "client_approved" | "client_passed" | "submitted";
  transitions: readonly Readonly<{
    fromState: string | null;
    occurredAt: Date;
    reason: string | null;
    toState: string;
  }>[];
}>;

async function insertCandidateHistory(
  owner: Client,
  input: Readonly<{
    companyId: string;
    definition: CandidateDefinition;
    roleId: string;
  }>,
): Promise<void> {
  const personId = randomUUID();
  const candidacyId = randomUUID();
  const events = input.definition.transitions.map((transition) =>
    Object.freeze({ eventId: randomUUID(), ...transition }),
  );
  const first = events[0];
  const last = events.at(-1);
  if (first === undefined || last === undefined) fail("missing event history");

  await owner.query(
    `insert into app.people (id, full_name)
     values ($1::uuid, 'Synthetic dashboard candidate')`,
    [personId],
  );
  await owner.query(
    `insert into app.candidacies (
       id, role_id, person_id, current_pipeline_state,
       current_state_event_id, surfaced_at
     )
     values ($1::uuid, $2::uuid, $3::uuid, $4::app.candidate_pipeline_state,
       $5::uuid, $6::timestamptz)`,
    [
      candidacyId,
      input.roleId,
      personId,
      input.definition.finalState,
      last.eventId,
      first.occurredAt,
    ],
  );

  for (const [index, event] of events.entries()) {
    await owner.query(
      `insert into app.candidate_state_events (
         id, candidacy_id, sequence_number, role_id, company_id,
         from_state, to_state, actor_kind, source_type, reason, occurred_at
       )
       values (
         $1::uuid, $2::uuid, $3::bigint, $4::uuid, $5::uuid,
         $6::app.candidate_pipeline_state, $7::app.candidate_pipeline_state,
         'system', 'roles-dashboard-e2e', $8::text, $9::timestamptz
       )`,
      [
        event.eventId,
        candidacyId,
        index + 1,
        input.roleId,
        input.companyId,
        event.fromState,
        event.toState,
        event.reason,
        event.occurredAt,
      ],
    );
  }
}

function standardHistory(
  finalState: CandidateDefinition["finalState"],
  startDaysAgo: number,
): CandidateDefinition {
  const states = [
    "surfaced",
    "cpl_approved",
    "published",
    "replied",
    "submitted",
  ];
  if (finalState !== "submitted") states.push(finalState);
  return Object.freeze({
    finalState,
    transitions: Object.freeze(
      states.map((toState, index) =>
        Object.freeze({
          fromState: index === 0 ? null : states[index - 1]!,
          occurredAt:
            finalState === "client_approved" && index === states.length - 1
              ? new Date()
              : daysAgo(startDaysAgo - index),
          reason: toState === "client_passed" ? "Synthetic pass" : null,
          toState,
        }),
      ),
    ),
  });
}

export async function createRolesDashboardFixture(
  actor: DashboardActor,
): Promise<RolesDashboardFixture> {
  const suffix = randomUUID().slice(0, 8);
  const companyId = randomUUID();
  const companyName = `Dashboard ${suffix}`;
  const companySlug = `dashboard-${suffix}`;
  const companyTimeZone = "America/Toronto";
  const activeRoleId = randomUUID();
  const pausedRoleId = randomUUID();
  const draftRoleId = randomUUID();
  const archivedRoleId = randomUUID();
  const activeRoleTitle = `Active AE ${suffix}`;
  const pausedRoleTitle = `Paused SDR ${suffix}`;
  const draftRoleTitle = `Draft Engineer ${suffix}`;
  const archivedRoleTitle = `Archived Recruiter ${suffix}`;

  try {
    return await withOwnerClient(
      "provena_e2e_roles_dashboard_create",
      async (owner) => {
        await owner.query("begin");
        try {
          await owner.query("set local role provena_migrator");
          await owner.query("set constraints all deferred");
          await owner.query(
            `insert into app.companies (
               id, name, slug, primary_domain, time_zone, created_by_member_id
             )
             values (
               $1::uuid, $2::text, $3::extensions.citext,
               $4::extensions.citext, $5::text, $6::uuid
             )`,
            [
              companyId,
              companyName,
              companySlug,
              `${companySlug}.example`,
              companyTimeZone,
              actor.memberId,
            ],
          );

          for (const role of [
            {
              roleId: activeRoleId,
              status: "active" as const,
              title: activeRoleTitle,
            },
            {
              roleId: pausedRoleId,
              status: "paused" as const,
              title: pausedRoleTitle,
            },
            {
              roleId: draftRoleId,
              status: "draft" as const,
              title: draftRoleTitle,
            },
            {
              roleId: archivedRoleId,
              status: "archived" as const,
              title: archivedRoleTitle,
            },
          ]) {
            await insertRole(owner, {
              companyId,
              memberId: actor.memberId,
              ...role,
            });
          }

          await owner.query(
            `insert into app.role_target_events (
               id, role_id, sequence_number, old_target, new_target,
               effective_at, actor_member_id
             )
             values ($1::uuid, $2::uuid, 1, null, 3, $3::timestamptz, $4::uuid)`,
            [randomUUID(), activeRoleId, daysAgo(60), actor.memberId],
          );

          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("client_approved", 8),
            roleId: activeRoleId,
          });
          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("submitted", 10),
            roleId: activeRoleId,
          });
          await insertCandidateHistory(owner, {
            companyId,
            definition: standardHistory("client_passed", 12),
            roleId: activeRoleId,
          });
          await owner.query("commit");
        } catch (error) {
          await owner.query("rollback").catch(() => undefined);
          fail(error);
        }

        const read = await withWebClient(
          "provena_e2e_roles_dashboard_verify",
          (web) =>
            web.query<DashboardReadRow>(
              `select
               loaded.active_count,
               loaded.draft_count,
               loaded.archived_count,
               loaded.role_id,
               loaded.weekly_target,
               loaded.approved_this_week,
               loaded.total_submitted,
               loaded.pending_count,
               loaded.oldest_pending_business_days
             from private.load_roles_dashboard(
               $1::uuid, $2::uuid, 'active', pg_catalog.transaction_timestamp()
            ) as loaded`,
              [actor.memberId, actor.authUserId],
            ),
        );
        const active = read.rows.find((row) => row.role_id === activeRoleId);
        const first = read.rows[0];
        if (
          active === undefined ||
          first === undefined ||
          active.weekly_target === null ||
          active.approved_this_week === null ||
          active.total_submitted === null ||
          active.pending_count === null ||
          active.oldest_pending_business_days === null
        ) {
          fail("dashboard read did not return the fixture");
        }

        return Object.freeze({
          activeRoleId,
          activeRoleTitle,
          archivedRoleId,
          archivedRoleTitle,
          companyId,
          companyName,
          companySlug,
          companyTimeZone,
          counts: Object.freeze({
            active: Number(first.active_count),
            archived: Number(first.archived_count),
            draft: Number(first.draft_count),
          }),
          draftRoleId,
          draftRoleTitle,
          health: Object.freeze({
            approvedThisWeek: Number(active.approved_this_week),
            oldestPendingBusinessDays: active.oldest_pending_business_days,
            pendingCount: Number(active.pending_count),
            totalSubmitted: Number(active.total_submitted),
            weeklyTarget: active.weekly_target,
          }),
          pausedRoleId,
          pausedRoleTitle,
        });
      },
    );
  } catch (error) {
    fail(error);
  }
}

export async function readCompanySuppressionCount(
  companyId: string,
): Promise<number> {
  try {
    return await withOwnerClient(
      "provena_e2e_role_csv_count",
      async (owner) => {
        await owner.query("begin transaction read only");
        try {
          await owner.query("set local role provena_migrator");
          const result = await owner.query<{ count: number }>(
            "select count(*)::integer as count from app.company_suppressions where company_id=$1::uuid and is_active",
            [companyId],
          );
          const count = result.rows[0]?.count;
          if (typeof count !== "number")
            throw new Error("Suppression count unavailable");
          return count;
        } finally {
          await owner.query("rollback");
        }
      },
    );
  } catch {
    throw new Error("Synthetic suppression evidence unavailable");
  }
}
