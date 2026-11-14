import type {
  ApplyRoleBrainDiffCommand,
  ApplyRoleBrainDiffPortResult,
  ClaimRoleBrainDiffPortResult,
  CompleteRoleBrainDiffCommand,
  CompleteRoleBrainDiffPortResult,
  DecideRoleBrainDiffCommand,
  DecideRoleBrainDiffPortResult,
  LoadRoleBrainDiffWorkspacePortResult,
  RequestRoleBrainDiffCommand,
  RequestRoleBrainDiffPortResult,
  RetryRoleBrainDiffCommand,
  RetryRoleBrainDiffPortResult,
  RoleBrainDiffErrorCode,
  RoleBrainDiffPort,
} from "@provena/application";
import {
  roleBrainSections,
  type RoleBrainDiffDecision,
  type RoleBrainSection,
} from "@provena/domain";
import { aiRunCostArguments } from "./ai-run-cost.ts";

export type RoleBrainDiffQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

type ErrorFactory = () => Error;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeUuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && canonicalUuidPattern.test(value)
    ? value
    : null;
}

function readNullableUuid(value: unknown): string | null | undefined {
  return value === null ? null : (readUuid(value) ?? undefined);
}

function readInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value)) return value;
  if (typeof value === "bigint" && value <= BigInt(Number.MAX_SAFE_INTEGER)) {
    return Number(value);
  }
  return null;
}

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return (
    actual.length === expected.length &&
    actual.every((key, index) => key === expected[index])
  );
}

function exactRows(value: unknown, keys: readonly string[]) {
  if (!Array.isArray(value) || value.length === 0) return null;
  const rows: Record<string, unknown>[] = [];
  for (const row of value) {
    if (!isRecord(row) || !hasExactKeys(row, keys)) return null;
    rows.push(row);
  }
  return rows;
}

const requestKeys = [
  "aiRunId",
  "changeSetId",
  "companyId",
  "jobId",
  "outboxEventId",
  "outcome",
  "roleId",
  "transcriptId",
  "wasReplayed",
] as const;

function mapRequest(
  value: unknown,
  command: RequestRoleBrainDiffCommand,
): RequestRoleBrainDiffPortResult;
function mapRequest(
  value: unknown,
  command: RetryRoleBrainDiffCommand,
): RetryRoleBrainDiffPortResult;
function mapRequest(
  value: unknown,
  command: RequestRoleBrainDiffCommand | RetryRoleBrainDiffCommand,
): RequestRoleBrainDiffPortResult | RetryRoleBrainDiffPortResult {
  const rows = exactRows(value, requestKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain diff request result.");
  }
  const row = rows[0]!;
  const failures = new Set(
    "transcriptId" in command
      ? [
          "actor_forbidden",
          "brain_empty",
          "idempotency_conflict",
          "prompt_unavailable",
          "role_not_found",
          "stale",
          "transcript_not_found",
          "transcript_not_newer",
        ]
      : [
          "actor_forbidden",
          "idempotency_conflict",
          "not_retryable",
          "prompt_unavailable",
          "retry_exhausted",
          "role_not_found",
          "stale",
          "transcript_not_found",
        ],
  );
  if (typeof row.outcome === "string" && failures.has(row.outcome)) {
    if (
      Object.entries(row).some(([key, entry]) =>
        key === "outcome"
          ? false
          : key === "wasReplayed"
            ? entry !== false
            : entry !== null,
      )
    ) {
      throw new Error("Invalid Role Brain diff request result.");
    }
    return Object.freeze({
      outcome: row.outcome as Exclude<
        RetryRoleBrainDiffPortResult["outcome"],
        "created" | "replayed"
      >,
    });
  }
  const changeSetId = readUuid(row.changeSetId);
  const jobId = readUuid(row.jobId);
  const aiRunId = readUuid(row.aiRunId);
  const outboxEventId = readUuid(row.outboxEventId);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const transcriptId = readUuid(row.transcriptId);
  if (
    (row.outcome !== "created" && row.outcome !== "replayed") ||
    changeSetId === null ||
    jobId === null ||
    aiRunId === null ||
    outboxEventId === null ||
    roleId !== command.roleId.toLowerCase() ||
    companyId === null ||
    transcriptId === null ||
    ("transcriptId" in command &&
      transcriptId !== command.transcriptId.toLowerCase()) ||
    row.wasReplayed !== (row.outcome === "replayed")
  ) {
    throw new Error("Invalid Role Brain diff request result.");
  }
  return Object.freeze({
    aiRunId,
    changeSetId,
    companyId,
    jobId,
    outboxEventId,
    outcome: row.outcome,
    roleId,
    transcriptId,
    wasReplayed: row.wasReplayed,
  });
}

const claimKeys = [
  "aiRunId",
  "baseItems",
  "baseVersionId",
  "baseVersionNumber",
  "changeSetId",
  "claimToken",
  "companyId",
  "jobId",
  "model",
  "outcome",
  "outputSchema",
  "promptTemplate",
  "promptVersionId",
  "roleBrainId",
  "roleId",
  "schemaVersion",
  "transcriptId",
  "transcriptLines",
] as const;

function mapClaim(value: unknown): ClaimRoleBrainDiffPortResult {
  const rows = exactRows(value, claimKeys);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain diff claim result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "already_completed" ||
    row.outcome === "lease_active" ||
    row.outcome === "not_found" ||
    row.outcome === "stale"
  ) {
    return Object.freeze({ outcome: row.outcome });
  }
  const jobId = readUuid(row.jobId);
  const aiRunId = readUuid(row.aiRunId);
  const changeSetId = readUuid(row.changeSetId);
  const claimToken = readUuid(row.claimToken);
  const roleId = readUuid(row.roleId);
  const companyId = readUuid(row.companyId);
  const roleBrainId = readUuid(row.roleBrainId);
  const transcriptId = readUuid(row.transcriptId);
  const baseVersionId = readUuid(row.baseVersionId);
  const promptVersionId = readUuid(row.promptVersionId);
  const baseVersionNumber = readInteger(row.baseVersionNumber);
  if (
    row.outcome !== "claimed" ||
    jobId === null ||
    aiRunId === null ||
    changeSetId === null ||
    claimToken === null ||
    roleId === null ||
    companyId === null ||
    roleBrainId === null ||
    transcriptId === null ||
    baseVersionId === null ||
    promptVersionId === null ||
    baseVersionNumber === null ||
    baseVersionNumber < 1 ||
    typeof row.model !== "string" ||
    row.model === "" ||
    typeof row.promptTemplate !== "string" ||
    row.promptTemplate === "" ||
    !isRecord(row.outputSchema) ||
    row.schemaVersion !== 1 ||
    !Array.isArray(row.baseItems) ||
    !Array.isArray(row.transcriptLines)
  ) {
    throw new Error("Invalid Role Brain diff claim result.");
  }
  const baseItems = row.baseItems.map((item) => {
    if (
      !isRecord(item) ||
      !hasExactKeys(item, ["displayText", "ordinal", "section", "stableKey"]) ||
      typeof item.displayText !== "string" ||
      item.displayText.trim() === "" ||
      typeof item.stableKey !== "string" ||
      item.stableKey.trim() === "" ||
      !roleBrainSections.includes(item.section as RoleBrainSection)
    ) {
      throw new Error("Invalid Role Brain diff claim result.");
    }
    const ordinal = readInteger(item.ordinal);
    if (ordinal === null || ordinal < 0) {
      throw new Error("Invalid Role Brain diff claim result.");
    }
    return Object.freeze({
      displayText: item.displayText,
      ordinal,
      section: item.section as RoleBrainSection,
      stableKey: item.stableKey,
    });
  });
  const transcriptLines = row.transcriptLines.map((line, index) => {
    if (
      !isRecord(line) ||
      !hasExactKeys(line, ["id", "lineNumber", "speakerLabel", "text"]) ||
      readUuid(line.id) === null ||
      line.lineNumber !== index + 1 ||
      typeof line.text !== "string" ||
      (line.speakerLabel !== null && typeof line.speakerLabel !== "string")
    ) {
      throw new Error("Invalid Role Brain diff claim result.");
    }
    return Object.freeze({
      id: line.id as string,
      lineNumber: index + 1,
      speakerLabel: line.speakerLabel as string | null,
      text: line.text,
    });
  });
  if (transcriptLines.length === 0) {
    throw new Error("Invalid Role Brain diff claim result.");
  }
  return Object.freeze({
    claim: Object.freeze({
      aiRunId,
      baseVersion: Object.freeze({
        id: baseVersionId,
        items: Object.freeze(baseItems),
        versionNumber: baseVersionNumber,
      }),
      changeSetId,
      claimToken,
      companyId,
      jobId,
      model: row.model,
      outputSchema: row.outputSchema,
      promptTemplate: row.promptTemplate,
      promptVersionId,
      roleBrainId,
      roleId,
      schemaVersion: 1,
      transcript: Object.freeze({
        id: transcriptId,
        lines: Object.freeze(transcriptLines),
      }),
    }),
    outcome: "claimed",
  });
}

function mapComplete(value: unknown): CompleteRoleBrainDiffPortResult {
  const rows = exactRows(value, ["outcome", "proposalCount"]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain diff completion result.");
  }
  const row = rows[0]!;
  if (row.outcome === "not_found" || row.outcome === "stale") {
    if (row.proposalCount !== null) {
      throw new Error("Invalid Role Brain diff completion result.");
    }
    return Object.freeze({ outcome: row.outcome });
  }
  const proposalCount = readInteger(row.proposalCount);
  if (
    (row.outcome !== "completed" && row.outcome !== "replayed") ||
    proposalCount === null ||
    proposalCount < 0
  ) {
    throw new Error("Invalid Role Brain diff completion result.");
  }
  return Object.freeze({ outcome: row.outcome, proposalCount });
}

function mapDecision(value: unknown): DecideRoleBrainDiffPortResult {
  const rows = exactRows(value, [
    "decision",
    "lockVersion",
    "outcome",
    "proposalId",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain diff decision result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "conflict" ||
    row.outcome === "not_found" ||
    row.outcome === "stale"
  ) {
    return Object.freeze({ outcome: row.outcome });
  }
  const proposalId = readUuid(row.proposalId);
  const lockVersion = readInteger(row.lockVersion);
  if (
    (row.outcome !== "decided" && row.outcome !== "replayed") ||
    proposalId === null ||
    (row.decision !== "accepted" && row.decision !== "rejected") ||
    lockVersion === null ||
    lockVersion < 0
  ) {
    throw new Error("Invalid Role Brain diff decision result.");
  }
  return Object.freeze({
    decision: row.decision,
    lockVersion,
    outcome: row.outcome,
    proposalId,
  });
}

function mapApply(value: unknown): ApplyRoleBrainDiffPortResult {
  const rows = exactRows(value, [
    "acceptedCount",
    "outcome",
    "versionId",
    "versionNumber",
  ]);
  if (rows === null || rows.length !== 1) {
    throw new Error("Invalid Role Brain diff apply result.");
  }
  const row = rows[0]!;
  if (
    row.outcome === "actor_forbidden" ||
    row.outcome === "conflict" ||
    row.outcome === "not_found" ||
    row.outcome === "pending_decisions" ||
    row.outcome === "stale"
  ) {
    return Object.freeze({ outcome: row.outcome });
  }
  const acceptedCount = readInteger(row.acceptedCount);
  const versionId = readNullableUuid(row.versionId);
  const versionNumber =
    row.versionNumber === null ? null : readInteger(row.versionNumber);
  if (
    (row.outcome !== "applied" && row.outcome !== "replayed") ||
    acceptedCount === null ||
    acceptedCount < 0 ||
    versionId === undefined ||
    (versionNumber === null) !== (versionId === null) ||
    (versionNumber !== null && versionNumber < 1)
  ) {
    throw new Error("Invalid Role Brain diff apply result.");
  }
  return Object.freeze({
    acceptedCount,
    outcome: row.outcome,
    versionId,
    versionNumber,
  });
}

const workspaceKeys = [
  "actionState",
  "appliedVersionId",
  "baseVersionId",
  "beforeDisplayText",
  "brainLockVersion",
  "changeSetCreatedAt",
  "changeSetErrorCode",
  "changeSetId",
  "changeSetLockVersion",
  "changeSetStatus",
  "changeSetTranscriptId",
  "currentVersionId",
  "currentVersionTranscriptId",
  "evidenceLineId",
  "evidenceLineNumber",
  "evidenceSpeakerLabel",
  "evidenceText",
  "outcome",
  "proposalDecision",
  "proposalId",
  "proposalOperation",
  "proposalOrdinal",
  "proposalSection",
  "proposedDisplayText",
  "recoveryOutcome",
  "roleId",
  "retryAttemptNumber",
  "retryChangeSetId",
  "latestTranscriptId",
  "targetStableKey",
] as const;

function mapWorkspace(value: unknown): LoadRoleBrainDiffWorkspacePortResult {
  const rows = exactRows(value, workspaceKeys);
  if (rows === null) throw new Error("Invalid Role Brain diff workspace.");
  const first = rows[0]!;
  if (first.recoveryOutcome !== first.outcome)
    throw new Error("Invalid Role Brain diff workspace.");
  if (
    first.outcome === "actor_forbidden" ||
    first.outcome === "role_not_found"
  ) {
    if (rows.length !== 1)
      throw new Error("Invalid Role Brain diff workspace.");
    return Object.freeze({ outcome: first.outcome });
  }
  const roleId = readUuid(first.roleId);
  const brainLockVersion = readInteger(first.brainLockVersion);
  const currentVersionId = readNullableUuid(first.currentVersionId);
  const currentVersionTranscriptId = readNullableUuid(
    first.currentVersionTranscriptId,
  );
  const latestTranscriptId = readNullableUuid(first.latestTranscriptId);
  const retryChangeSetId = readNullableUuid(first.retryChangeSetId);
  const retryAttemptNumber =
    first.retryAttemptNumber === null
      ? null
      : readInteger(first.retryAttemptNumber);
  const recoveryActions = new Set([
    "fresh_newer_transcript",
    "fresh_obsolete_base",
    "none",
    "retry_exact",
    "retry_exhausted",
  ]);
  if (
    first.outcome !== "loaded" ||
    roleId === null ||
    brainLockVersion === null ||
    brainLockVersion < 0 ||
    currentVersionId === undefined ||
    currentVersionTranscriptId === undefined ||
    latestTranscriptId === undefined ||
    retryChangeSetId === undefined ||
    !recoveryActions.has(first.actionState as string) ||
    (retryAttemptNumber !== null &&
      (retryAttemptNumber < 1 || retryAttemptNumber > 6)) ||
    (first.actionState === "retry_exact" ||
      first.actionState === "retry_exhausted") !==
      (retryChangeSetId !== null && retryAttemptNumber !== null) ||
    (first.actionState === "retry_exact" && retryAttemptNumber === 6) ||
    (first.actionState === "retry_exhausted" && retryAttemptNumber !== 6)
  ) {
    throw new Error("Invalid Role Brain diff workspace.");
  }
  if (first.changeSetId === null) {
    if (rows.length !== 1 || first.proposalId !== null) {
      throw new Error("Invalid Role Brain diff workspace.");
    }
    return Object.freeze({
      outcome: "loaded",
      workspace: Object.freeze({
        brainLockVersion,
        currentVersionId,
        currentVersionTranscriptId,
        latestChangeSet: null,
        recovery: Object.freeze({
          action: first.actionState as
            | "fresh_newer_transcript"
            | "fresh_obsolete_base"
            | "none"
            | "retry_exact"
            | "retry_exhausted",
          attemptNumber: retryAttemptNumber,
          latestTranscriptId,
          retryChangeSetId,
        }),
        roleId,
      }),
    });
  }
  const changeSetId = readUuid(first.changeSetId);
  const transcriptId = readUuid(first.changeSetTranscriptId);
  const baseVersionId = readUuid(first.baseVersionId);
  const appliedVersionId = readNullableUuid(first.appliedVersionId);
  const lockVersion = readInteger(first.changeSetLockVersion);
  const statuses = new Set([
    "applied",
    "dead_lettered",
    "failed",
    "pending",
    "processing",
    "reviewable",
    "stale",
  ]);
  if (
    changeSetId === null ||
    transcriptId === null ||
    baseVersionId === null ||
    appliedVersionId === undefined ||
    lockVersion === null ||
    lockVersion < 0 ||
    !statuses.has(first.changeSetStatus as string) ||
    !(first.changeSetCreatedAt instanceof Date) ||
    Number.isNaN(first.changeSetCreatedAt.getTime()) ||
    (first.changeSetErrorCode !== null &&
      typeof first.changeSetErrorCode !== "string")
  ) {
    throw new Error("Invalid Role Brain diff workspace.");
  }
  type Proposal = NonNullable<
    Extract<
      LoadRoleBrainDiffWorkspacePortResult,
      { outcome: "loaded" }
    >["workspace"]["latestChangeSet"]
  >["proposals"][number];
  const proposals = new Map<
    string,
    Omit<Proposal, "evidence"> & {
      evidence: Array<Proposal["evidence"][number]>;
    }
  >();
  const proposalOrder: string[] = [];
  for (const row of rows) {
    if (
      row.roleId !== roleId ||
      row.changeSetId !== changeSetId ||
      row.changeSetTranscriptId !== transcriptId ||
      row.baseVersionId !== baseVersionId ||
      row.changeSetStatus !== first.changeSetStatus ||
      row.changeSetLockVersion !== first.changeSetLockVersion
    ) {
      throw new Error("Invalid Role Brain diff workspace.");
    }
    if (row.proposalId === null) continue;
    const proposalId = readUuid(row.proposalId);
    const ordinal = readInteger(row.proposalOrdinal);
    if (
      proposalId === null ||
      ordinal === null ||
      ordinal < 0 ||
      !roleBrainSections.includes(row.proposalSection as RoleBrainSection) ||
      !["add", "change", "remove"].includes(row.proposalOperation as string) ||
      !["pending", "accepted", "rejected"].includes(
        row.proposalDecision as string,
      ) ||
      (row.targetStableKey !== null &&
        typeof row.targetStableKey !== "string") ||
      (row.beforeDisplayText !== null &&
        typeof row.beforeDisplayText !== "string") ||
      (row.proposedDisplayText !== null &&
        typeof row.proposedDisplayText !== "string")
    ) {
      throw new Error("Invalid Role Brain diff workspace.");
    }
    let proposal = proposals.get(proposalId);
    if (proposal === undefined) {
      proposal = {
        beforeDisplayText: row.beforeDisplayText as string | null,
        decision: row.proposalDecision as RoleBrainDiffDecision,
        evidence: [],
        operation: row.proposalOperation as "add" | "change" | "remove",
        ordinal,
        proposalId,
        proposedDisplayText: row.proposedDisplayText as string | null,
        section: row.proposalSection as RoleBrainSection,
        targetStableKey: row.targetStableKey as string | null,
      };
      proposals.set(proposalId, proposal);
      proposalOrder.push(proposalId);
    }
    if (row.evidenceLineId !== null) {
      const lineId = readUuid(row.evidenceLineId);
      const lineNumber = readInteger(row.evidenceLineNumber);
      if (
        lineId === null ||
        lineNumber === null ||
        lineNumber < 1 ||
        typeof row.evidenceText !== "string" ||
        (row.evidenceSpeakerLabel !== null &&
          typeof row.evidenceSpeakerLabel !== "string")
      ) {
        throw new Error("Invalid Role Brain diff workspace.");
      }
      proposal.evidence.push(
        Object.freeze({
          lineId,
          lineNumber,
          speakerLabel: row.evidenceSpeakerLabel,
          text: row.evidenceText,
        }),
      );
    }
  }
  return Object.freeze({
    outcome: "loaded",
    workspace: Object.freeze({
      brainLockVersion,
      currentVersionId,
      currentVersionTranscriptId,
      latestChangeSet: Object.freeze({
        appliedVersionId,
        baseVersionId,
        changeSetId,
        createdAt: new Date(first.changeSetCreatedAt.getTime()),
        errorCode: first.changeSetErrorCode as string | null,
        lockVersion,
        proposals: Object.freeze(
          proposalOrder.map((proposalId) => {
            const proposal = proposals.get(proposalId)!;
            return Object.freeze({
              ...proposal,
              evidence: Object.freeze(proposal.evidence),
            });
          }),
        ),
        status: first.changeSetStatus as NonNullable<
          Extract<
            LoadRoleBrainDiffWorkspacePortResult,
            { outcome: "loaded" }
          >["workspace"]["latestChangeSet"]
        >["status"],
        transcriptId,
      }),
      recovery: Object.freeze({
        action: first.actionState as
          | "fresh_newer_transcript"
          | "fresh_obsolete_base"
          | "none"
          | "retry_exact"
          | "retry_exhausted",
        attemptNumber: retryAttemptNumber,
        latestTranscriptId,
        retryChangeSetId,
      }),
      roleId,
    }),
  });
}

export function createRoleBrainDiffRepository(
  execute: RoleBrainDiffQueryExecutor,
  createError: ErrorFactory = () =>
    new Error("Role Brain diff database unavailable."),
): RoleBrainDiffPort {
  return Object.freeze({
    async applyRoleBrainDiff(command: ApplyRoleBrainDiffCommand) {
      try {
        const values = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.changeSetId,
          command.correlationId,
        ].map(normalizeUuid);
        if (
          values.some((value) => value === null) ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          return Object.freeze({ outcome: "conflict" as const });
        }
        const rows = await execute`
          select outcome, version_id as "versionId",
            version_number as "versionNumber", accepted_count as "acceptedCount"
          from private.apply_role_brain_diff(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${command.expectedLockVersion}::bigint,
            ${values[4]}::uuid
          )
        `;
        return mapApply(rows);
      } catch {
        throw createError();
      }
    },
    async claimRoleBrainDiff(jobId: string, claimToken: string) {
      try {
        const canonical = normalizeUuid(jobId);
        const canonicalToken = normalizeUuid(claimToken);
        if (canonical === null || canonicalToken === null) {
          return Object.freeze({ outcome: "not_found" });
        }
        const rows = await execute`
          select outcome, job_id as "jobId", ai_run_id as "aiRunId",
            change_set_id as "changeSetId", role_id as "roleId",
            company_id as "companyId", role_brain_id as "roleBrainId",
            transcript_id as "transcriptId", base_version_id as "baseVersionId",
            base_version_number as "baseVersionNumber",
            prompt_version_id as "promptVersionId", model,
            prompt_template as "promptTemplate",
            output_schema_json as "outputSchema", schema_version as "schemaVersion",
            base_items_json as "baseItems",
            transcript_lines_json as "transcriptLines",
            claim_token as "claimToken"
          from private.claim_role_brain_diff(
            ${canonical}::uuid, ${canonicalToken}::uuid, 120::integer
          )
        `;
        return mapClaim(rows);
      } catch {
        throw createError();
      }
    },
    async completeRoleBrainDiff(command: CompleteRoleBrainDiffCommand) {
      try {
        const cost = aiRunCostArguments(command.cost);
        const values = [
          command.jobId,
          command.aiRunId,
          command.changeSetId,
          command.claimToken,
          command.transcriptId,
        ].map(normalizeUuid);
        if (
          values.some((value) => value === null) ||
          !Number.isSafeInteger(command.inputTokenCount) ||
          command.inputTokenCount < 0 ||
          !Number.isSafeInteger(command.outputTokenCount) ||
          command.outputTokenCount < 0 ||
          cost === null
        ) {
          return Object.freeze({ outcome: "stale" as const });
        }
        const rows = await execute`
          select outcome, proposal_count as "proposalCount"
          from private.complete_role_brain_diff(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${values[4]}::uuid,
            ${JSON.stringify(command.output)}::jsonb,
            ${JSON.stringify(command.proposals)}::jsonb,
            ${command.inputTokenCount}::integer,
            ${command.outputTokenCount}::integer,
            ${cost.costMicroUsd}::bigint, ${cost.status}::text
          )
        `;
        return mapComplete(rows);
      } catch {
        throw createError();
      }
    },
    async deadLetterRoleBrainDiff(jobId: string) {
      try {
        const canonical = normalizeUuid(jobId);
        if (canonical === null) return Object.freeze({ outcome: "not_found" });
        const rows = await execute`
          select outcome from private.dead_letter_role_brain_diff(${canonical}::uuid)
        `;
        const exact = exactRows(rows, ["outcome"]);
        if (
          exact === null ||
          exact.length !== 1 ||
          !["dead_lettered", "not_found", "replayed"].includes(
            exact[0]!.outcome as string,
          )
        ) {
          throw new Error("Invalid Role Brain diff dead-letter result.");
        }
        return Object.freeze({
          outcome: exact[0]!.outcome as
            "dead_lettered" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
    async decideRoleBrainDiff(command: DecideRoleBrainDiffCommand) {
      try {
        const values = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.changeSetId,
          command.proposalId,
          command.correlationId,
        ].map(normalizeUuid);
        if (
          values.some((value) => value === null) ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          return Object.freeze({ outcome: "conflict" as const });
        }
        const rows = await execute`
          select outcome, proposal_id as "proposalId", decision,
            lock_version as "lockVersion"
          from private.decide_role_brain_diff_proposal(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${values[4]}::uuid, ${command.decision}::text,
            ${command.expectedLockVersion}::bigint, ${values[5]}::uuid
          )
        `;
        return mapDecision(rows);
      } catch {
        throw createError();
      }
    },
    async failRoleBrainDiff(
      command: Parameters<RoleBrainDiffPort["failRoleBrainDiff"]>[0],
    ) {
      try {
        const values = [
          command.jobId,
          command.aiRunId,
          command.changeSetId,
          command.claimToken,
        ].map(normalizeUuid);
        if (values.some((value) => value === null)) {
          return Object.freeze({ outcome: "not_found" as const });
        }
        const rows = await execute`
          select outcome from private.fail_role_brain_diff(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid,
            ${command.errorCode satisfies RoleBrainDiffErrorCode}::text,
            ${command.retryable}::boolean
          )
        `;
        const exact = exactRows(rows, ["outcome"]);
        if (
          exact === null ||
          exact.length !== 1 ||
          !["failed", "not_found", "replayed"].includes(
            exact[0]!.outcome as string,
          )
        ) {
          throw new Error("Invalid Role Brain diff failure result.");
        }
        return Object.freeze({
          outcome: exact[0]!.outcome as "failed" | "not_found" | "replayed",
        });
      } catch {
        throw createError();
      }
    },
    async loadRoleBrainDiffWorkspace(
      query: Parameters<RoleBrainDiffPort["loadRoleBrainDiffWorkspace"]>[0],
    ) {
      try {
        const values = [
          query.actorMemberId,
          query.actorAuthUserId,
          query.roleId,
        ].map(normalizeUuid);
        if (values.some((value) => value === null)) {
          return Object.freeze({ outcome: "actor_forbidden" as const });
        }
        const rows = await execute`
          select workspace.outcome, role_id as "roleId",
            brain_lock_version as "brainLockVersion",
            current_version_id as "currentVersionId",
            current_version_transcript_id as "currentVersionTranscriptId",
            change_set_id as "changeSetId",
            change_set_transcript_id as "changeSetTranscriptId",
            base_version_id as "baseVersionId",
            change_set_status as "changeSetStatus",
            change_set_lock_version as "changeSetLockVersion",
            change_set_created_at as "changeSetCreatedAt",
            change_set_error_code as "changeSetErrorCode",
            applied_version_id as "appliedVersionId",
            proposal_id as "proposalId", proposal_ordinal as "proposalOrdinal",
            proposal_section as "proposalSection",
            proposal_operation as "proposalOperation",
            target_stable_key as "targetStableKey",
            before_display_text as "beforeDisplayText",
            proposed_display_text as "proposedDisplayText",
            proposal_decision as "proposalDecision",
            evidence_line_id as "evidenceLineId",
            evidence_line_number as "evidenceLineNumber",
            evidence_speaker_label as "evidenceSpeakerLabel",
            evidence_text as "evidenceText",
            recovery.action_state as "actionState",
            recovery.latest_transcript_id as "latestTranscriptId",
            recovery.retry_change_set_id as "retryChangeSetId",
            recovery.retry_attempt_number as "retryAttemptNumber",
            recovery.outcome as "recoveryOutcome"
          from private.load_role_brain_diff_workspace(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid
          ) as workspace
          cross join private.load_role_brain_diff_recovery_state(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid
          ) as recovery
        `;
        return mapWorkspace(rows);
      } catch {
        throw createError();
      }
    },
    async requestRoleBrainDiff(command: RequestRoleBrainDiffCommand) {
      try {
        const values = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.transcriptId,
          command.expectedCurrentVersionId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        if (
          values.some((value) => value === null) ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          return Object.freeze({ outcome: "idempotency_conflict" as const });
        }
        const rows = await execute`
          select outcome, change_set_id as "changeSetId", job_id as "jobId",
            ai_run_id as "aiRunId", outbox_event_id as "outboxEventId",
            role_id as "roleId", company_id as "companyId",
            transcript_id as "transcriptId", was_replayed as "wasReplayed"
          from private.request_role_brain_diff(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${values[4]}::uuid,
            ${command.expectedLockVersion}::bigint, ${values[5]}::uuid,
            ${values[6]}::uuid
          )
        `;
        return mapRequest(rows, command);
      } catch {
        throw createError();
      }
    },
    async retryRoleBrainDiff(command: RetryRoleBrainDiffCommand) {
      try {
        const values = [
          command.actorMemberId,
          command.actorAuthUserId,
          command.roleId,
          command.predecessorChangeSetId,
          command.expectedCurrentVersionId,
          command.idempotencyKey,
          command.correlationId,
        ].map(normalizeUuid);
        if (
          values.some((value) => value === null) ||
          !Number.isSafeInteger(command.expectedLockVersion) ||
          command.expectedLockVersion < 0
        ) {
          return Object.freeze({ outcome: "idempotency_conflict" as const });
        }
        const rows = await execute`
          select outcome, change_set_id as "changeSetId", job_id as "jobId",
            ai_run_id as "aiRunId", outbox_event_id as "outboxEventId",
            role_id as "roleId", company_id as "companyId",
            transcript_id as "transcriptId", was_replayed as "wasReplayed"
          from private.retry_role_brain_diff(
            ${values[0]}::uuid, ${values[1]}::uuid, ${values[2]}::uuid,
            ${values[3]}::uuid, ${values[4]}::uuid,
            ${command.expectedLockVersion}::bigint, ${values[5]}::uuid,
            ${values[6]}::uuid
          )
        `;
        return mapRequest(rows, command);
      } catch {
        throw createError();
      }
    },
  });
}
