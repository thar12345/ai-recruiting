import { roleBrainDiffOutputSchema } from "@provena/contracts";
import {
  groundRoleBrainDiff,
  type AiRunCost,
  type GroundedRoleBrainDiffProposal,
  type RoleBrainDiffBaseItem,
  type ModelUsage,
  type RoleBrainDiffDecision,
  type RoleBrainSection,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type { RoleBrainActor } from "./role-brain.ts";

export const roleBrainDiffErrorCodes = [
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "role_brain_diff_output_invalid",
  "role_brain_diff_evidence_invalid",
] as const;

export type RoleBrainDiffErrorCode = (typeof roleBrainDiffErrorCodes)[number];

export type RequestRoleBrainDiffCommand = RoleBrainActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: number;
    idempotencyKey: string;
    roleId: string;
    transcriptId: string;
  }>;

export type RequestedRoleBrainDiff = Readonly<{
  aiRunId: string;
  changeSetId: string;
  companyId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  transcriptId: string;
  wasReplayed: boolean;
}>;

export type RequestRoleBrainDiffPortResult =
  | (RequestedRoleBrainDiff & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "brain_empty"
        | "idempotency_conflict"
        | "prompt_unavailable"
        | "role_not_found"
        | "stale"
        | "transcript_not_found"
        | "transcript_not_newer";
    }>;

export type RetryRoleBrainDiffCommand = RoleBrainActor &
  Readonly<{
    correlationId: string;
    expectedCurrentVersionId: string;
    expectedLockVersion: number;
    idempotencyKey: string;
    predecessorChangeSetId: string;
    roleId: string;
  }>;

export type RetryRoleBrainDiffPortResult =
  | (RequestedRoleBrainDiff & Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "not_retryable"
        | "prompt_unavailable"
        | "retry_exhausted"
        | "role_not_found"
        | "stale"
        | "transcript_not_found";
    }>;

export type RoleBrainDiffClaim = Readonly<{
  aiRunId: string;
  baseVersion: Readonly<{
    id: string;
    items: readonly RoleBrainDiffBaseItem[];
    versionNumber: number;
  }>;
  changeSetId: string;
  claimToken: string;
  companyId: string;
  jobId: string;
  model: string;
  outputSchema: unknown;
  promptTemplate: string;
  promptVersionId: string;
  roleBrainId: string;
  roleId: string;
  schemaVersion: number;
  transcript: Readonly<{
    id: string;
    lines: readonly Readonly<{
      id: string;
      lineNumber: number;
      speakerLabel: string | null;
      text: string;
    }>[];
  }>;
}>;

export type ClaimRoleBrainDiffPortResult =
  | Readonly<{
      outcome: "already_completed" | "lease_active" | "not_found" | "stale";
    }>
  | Readonly<{ claim: RoleBrainDiffClaim; outcome: "claimed" }>;

export type CompleteRoleBrainDiffCommand = Readonly<{
  aiRunId: string;
  changeSetId: string;
  claimToken: string;
  cost: AiRunCost;
  inputTokenCount: number;
  jobId: string;
  output: unknown;
  outputTokenCount: number;
  proposals: readonly GroundedRoleBrainDiffProposal[];
  transcriptId: string;
}>;

export type CompleteRoleBrainDiffPortResult = Readonly<{
  outcome: "completed" | "not_found" | "replayed" | "stale";
  proposalCount?: number;
}>;

export type RoleBrainDiffExtractorOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: RoleBrainDiffErrorCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface RoleBrainDiffExtractorPort {
  readonly extractDiff: (
    request: Readonly<{
      baseItems: readonly RoleBrainDiffBaseItem[];
      model: string;
      outputSchema: unknown;
      promptTemplate: string;
      schemaVersion: number;
      transcriptLines: readonly Readonly<{
        lineNumber: number;
        speakerLabel: string | null;
        text: string;
      }>[];
    }>,
  ) => Promise<RoleBrainDiffExtractorOutcome>;
}

export type DecideRoleBrainDiffCommand = RoleBrainActor &
  Readonly<{
    changeSetId: string;
    correlationId: string;
    decision: Exclude<RoleBrainDiffDecision, "pending">;
    expectedLockVersion: number;
    proposalId: string;
    roleId: string;
  }>;

export type DecideRoleBrainDiffPortResult =
  | Readonly<{
      decision: Exclude<RoleBrainDiffDecision, "pending">;
      lockVersion: number;
      outcome: "decided" | "replayed";
      proposalId: string;
    }>
  | Readonly<{
      outcome: "actor_forbidden" | "conflict" | "not_found" | "stale";
    }>;

export type ApplyRoleBrainDiffCommand = RoleBrainActor &
  Readonly<{
    changeSetId: string;
    correlationId: string;
    expectedLockVersion: number;
    roleId: string;
  }>;

export type ApplyRoleBrainDiffPortResult =
  | Readonly<{
      acceptedCount: number;
      outcome: "applied" | "replayed";
      versionId: string | null;
      versionNumber: number | null;
    }>
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "conflict"
        | "not_found"
        | "pending_decisions"
        | "stale";
    }>;

export type RoleBrainDiffWorkspaceSnapshot = Readonly<{
  brainLockVersion: number;
  currentVersionId: string | null;
  currentVersionTranscriptId: string | null;
  latestChangeSet: Readonly<{
    appliedVersionId: string | null;
    baseVersionId: string;
    changeSetId: string;
    createdAt: Date;
    errorCode: string | null;
    lockVersion: number;
    proposals: readonly Readonly<{
      beforeDisplayText: string | null;
      decision: RoleBrainDiffDecision;
      evidence: readonly Readonly<{
        lineId: string;
        lineNumber: number;
        speakerLabel: string | null;
        text: string;
      }>[];
      operation: "add" | "change" | "remove";
      ordinal: number;
      proposalId: string;
      proposedDisplayText: string | null;
      section: RoleBrainSection;
      targetStableKey: string | null;
    }>[];
    status:
      | "applied"
      | "dead_lettered"
      | "failed"
      | "pending"
      | "processing"
      | "reviewable"
      | "stale";
    transcriptId: string;
  }> | null;
  recovery: Readonly<{
    action:
      | "fresh_newer_transcript"
      | "fresh_obsolete_base"
      | "none"
      | "retry_exact"
      | "retry_exhausted";
    attemptNumber: number | null;
    latestTranscriptId: string | null;
    retryChangeSetId: string | null;
  }>;
  roleId: string;
}>;

export type LoadRoleBrainDiffWorkspacePortResult =
  | Readonly<{ outcome: "actor_forbidden" | "role_not_found" }>
  | Readonly<{
      outcome: "loaded";
      workspace: RoleBrainDiffWorkspaceSnapshot;
    }>;

export interface RoleBrainDiffPort {
  readonly applyRoleBrainDiff: (
    command: ApplyRoleBrainDiffCommand,
  ) => Promise<ApplyRoleBrainDiffPortResult>;
  readonly claimRoleBrainDiff: (
    jobId: string,
    claimToken: string,
  ) => Promise<ClaimRoleBrainDiffPortResult>;
  readonly completeRoleBrainDiff: (
    command: CompleteRoleBrainDiffCommand,
  ) => Promise<CompleteRoleBrainDiffPortResult>;
  readonly deadLetterRoleBrainDiff: (
    jobId: string,
  ) => Promise<
    Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly decideRoleBrainDiff: (
    command: DecideRoleBrainDiffCommand,
  ) => Promise<DecideRoleBrainDiffPortResult>;
  readonly failRoleBrainDiff: (
    command: Readonly<{
      aiRunId: string;
      changeSetId: string;
      claimToken: string;
      errorCode: RoleBrainDiffErrorCode;
      jobId: string;
      retryable: boolean;
    }>,
  ) => Promise<Readonly<{ outcome: "failed" | "not_found" | "replayed" }>>;
  readonly loadRoleBrainDiffWorkspace: (
    query: RoleBrainActor & Readonly<{ roleId: string }>,
  ) => Promise<LoadRoleBrainDiffWorkspacePortResult>;
  readonly requestRoleBrainDiff: (
    command: RequestRoleBrainDiffCommand,
  ) => Promise<RequestRoleBrainDiffPortResult>;
  readonly retryRoleBrainDiff: (
    command: RetryRoleBrainDiffCommand,
  ) => Promise<RetryRoleBrainDiffPortResult>;
}

export type RunRoleBrainDiffResult = Readonly<{
  changeSetId: string | null;
  jobId: string;
  outcome:
    | "already_completed"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale";
  proposalCount: number;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function safeRunResult(
  jobId: string,
  outcome: RunRoleBrainDiffResult["outcome"],
  details: Readonly<{ changeSetId?: string; proposalCount?: number }> = {},
): RunRoleBrainDiffResult {
  return Object.freeze({
    changeSetId: details.changeSetId ?? null,
    jobId,
    outcome,
    proposalCount: details.proposalCount ?? 0,
  });
}

function evidenceBearingTranscriptLines(
  lines: RoleBrainDiffClaim["transcript"]["lines"],
): RoleBrainDiffClaim["transcript"]["lines"] {
  return Object.freeze(lines.filter((line) => line.text.trim() !== ""));
}

/** Run one sensitive weekly comparison without persisting its prompt inputs. */
export async function runRoleBrainDiff(
  port: RoleBrainDiffPort,
  extractor: RoleBrainDiffExtractorPort,
  jobId: string,
  claimToken: string,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunRoleBrainDiffResult> {
  if (!uuidPattern.test(jobId) || !uuidPattern.test(claimToken)) {
    return safeRunResult(jobId, "not_found");
  }
  const claimed = await port.claimRoleBrainDiff(jobId, claimToken);
  if (claimed.outcome === "lease_active") {
    return safeRunResult(jobId, "retryable_failure");
  }
  if (claimed.outcome !== "claimed") {
    return safeRunResult(jobId, claimed.outcome);
  }
  const { claim } = claimed;
  const transcriptLines = evidenceBearingTranscriptLines(
    claim.transcript.lines,
  );
  if (transcriptLines.length === 0) {
    await port.failRoleBrainDiff({
      aiRunId: claim.aiRunId,
      changeSetId: claim.changeSetId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_diff_evidence_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed", {
      changeSetId: claim.changeSetId,
    });
  }
  let extracted: RoleBrainDiffExtractorOutcome;
  try {
    extracted = await extractor.extractDiff({
      baseItems: claim.baseVersion.items,
      model: claim.model,
      outputSchema: claim.outputSchema,
      promptTemplate: claim.promptTemplate,
      schemaVersion: claim.schemaVersion,
      transcriptLines,
    });
  } catch {
    extracted = Object.freeze({
      errorCode: "provider_unknown_failure",
      outcome: "failed",
      retryable: true,
    });
  }
  if (extracted.outcome === "failed") {
    await port.failRoleBrainDiff({
      aiRunId: claim.aiRunId,
      changeSetId: claim.changeSetId,
      claimToken: claim.claimToken,
      errorCode: extracted.errorCode,
      jobId,
      retryable: extracted.retryable,
    });
    return safeRunResult(
      jobId,
      extracted.retryable ? "retryable_failure" : "failed",
      { changeSetId: claim.changeSetId },
    );
  }
  const parsed = roleBrainDiffOutputSchema.safeParse(extracted.output);
  if (!parsed.success) {
    await port.failRoleBrainDiff({
      aiRunId: claim.aiRunId,
      changeSetId: claim.changeSetId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_diff_output_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed", {
      changeSetId: claim.changeSetId,
    });
  }
  const grounded = groundRoleBrainDiff(
    claim.changeSetId,
    parsed.data,
    claim.baseVersion.items,
    transcriptLines,
  );
  if (!grounded.ok) {
    await port.failRoleBrainDiff({
      aiRunId: claim.aiRunId,
      changeSetId: claim.changeSetId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_diff_evidence_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed", {
      changeSetId: claim.changeSetId,
    });
  }
  const completed = await port.completeRoleBrainDiff({
    aiRunId: claim.aiRunId,
    changeSetId: claim.changeSetId,
    claimToken: claim.claimToken,
    cost: priceOpenAiRun(claim.model, extracted.usage, clock),
    inputTokenCount: extracted.inputTokenCount,
    jobId,
    output: parsed.data,
    outputTokenCount: extracted.outputTokenCount,
    proposals: grounded.value,
    transcriptId: claim.transcript.id,
  });
  if (completed.outcome === "completed" || completed.outcome === "replayed") {
    return safeRunResult(jobId, "completed", {
      changeSetId: claim.changeSetId,
      proposalCount: completed.proposalCount ?? 0,
    });
  }
  return safeRunResult(jobId, completed.outcome, {
    changeSetId: claim.changeSetId,
  });
}

function validActor(
  command: RoleBrainActor & Readonly<{ roleId: string }>,
): boolean {
  return (
    uuidPattern.test(command.actorAuthUserId) &&
    uuidPattern.test(command.actorMemberId) &&
    uuidPattern.test(command.roleId)
  );
}

export async function requestRoleBrainDiff(
  port: RoleBrainDiffPort,
  command: RequestRoleBrainDiffCommand,
) {
  if (
    !validActor(command) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.expectedCurrentVersionId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !uuidPattern.test(command.transcriptId) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_diff_conflict",
        kind: "conflict",
      }),
      ok: false as const,
    });
  }
  const result = await port.requestRoleBrainDiff(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({ diff: result, ok: true as const });
  }
  const errors = {
    actor_forbidden: { code: "role_brain_diff_forbidden", kind: "forbidden" },
    brain_empty: { code: "role_brain_diff_unavailable", kind: "unavailable" },
    idempotency_conflict: {
      code: "role_brain_diff_conflict",
      kind: "conflict",
    },
    prompt_unavailable: {
      code: "role_brain_diff_unavailable",
      kind: "unavailable",
    },
    role_not_found: {
      code: "role_brain_diff_role_not_found",
      kind: "not_found",
    },
    stale: { code: "role_brain_diff_conflict", kind: "conflict" },
    transcript_not_found: {
      code: "role_brain_diff_transcript_not_found",
      kind: "not_found",
    },
    transcript_not_newer: {
      code: "role_brain_diff_transcript_not_newer",
      kind: "conflict",
    },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false as const,
  });
}

export async function retryRoleBrainDiff(
  port: RoleBrainDiffPort,
  command: RetryRoleBrainDiffCommand,
) {
  if (
    !validActor(command) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.expectedCurrentVersionId) ||
    !uuidPattern.test(command.idempotencyKey) ||
    !uuidPattern.test(command.predecessorChangeSetId) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_diff_conflict",
        kind: "conflict",
      }),
      ok: false as const,
    });
  }
  const result = await port.retryRoleBrainDiff(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({ diff: result, ok: true as const });
  }
  const errors = {
    actor_forbidden: { code: "role_brain_diff_forbidden", kind: "forbidden" },
    idempotency_conflict: {
      code: "role_brain_diff_conflict",
      kind: "conflict",
    },
    not_retryable: { code: "role_brain_diff_not_retryable", kind: "conflict" },
    prompt_unavailable: {
      code: "role_brain_diff_unavailable",
      kind: "unavailable",
    },
    retry_exhausted: {
      code: "role_brain_diff_retry_exhausted",
      kind: "conflict",
    },
    role_not_found: {
      code: "role_brain_diff_role_not_found",
      kind: "not_found",
    },
    stale: { code: "role_brain_diff_stale", kind: "conflict" },
    transcript_not_found: {
      code: "role_brain_diff_transcript_not_found",
      kind: "not_found",
    },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false as const,
  });
}

export async function decideRoleBrainDiff(
  port: RoleBrainDiffPort,
  command: DecideRoleBrainDiffCommand,
) {
  if (
    !validActor(command) ||
    !uuidPattern.test(command.changeSetId) ||
    !uuidPattern.test(command.correlationId) ||
    !uuidPattern.test(command.proposalId) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0 ||
    (command.decision !== "accepted" && command.decision !== "rejected")
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_diff_conflict",
        kind: "conflict",
      }),
      ok: false as const,
    });
  }
  const result = await port.decideRoleBrainDiff(command);
  if (result.outcome === "decided" || result.outcome === "replayed") {
    return Object.freeze({ decision: result, ok: true as const });
  }
  const errors = {
    actor_forbidden: { code: "role_brain_diff_forbidden", kind: "forbidden" },
    conflict: { code: "role_brain_diff_conflict", kind: "conflict" },
    not_found: { code: "role_brain_diff_not_found", kind: "not_found" },
    stale: { code: "role_brain_diff_stale", kind: "conflict" },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false as const,
  });
}

export async function applyRoleBrainDiff(
  port: RoleBrainDiffPort,
  command: ApplyRoleBrainDiffCommand,
) {
  if (
    !validActor(command) ||
    !uuidPattern.test(command.changeSetId) ||
    !uuidPattern.test(command.correlationId) ||
    !Number.isSafeInteger(command.expectedLockVersion) ||
    command.expectedLockVersion < 0
  ) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_diff_conflict",
        kind: "conflict",
      }),
      ok: false as const,
    });
  }
  const result = await port.applyRoleBrainDiff(command);
  if (result.outcome === "applied" || result.outcome === "replayed") {
    return Object.freeze({ application: result, ok: true as const });
  }
  const errors = {
    actor_forbidden: { code: "role_brain_diff_forbidden", kind: "forbidden" },
    conflict: { code: "role_brain_diff_conflict", kind: "conflict" },
    not_found: { code: "role_brain_diff_not_found", kind: "not_found" },
    pending_decisions: { code: "role_brain_diff_pending", kind: "validation" },
    stale: { code: "role_brain_diff_stale", kind: "conflict" },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false as const,
  });
}

export async function loadRoleBrainDiffWorkspace(
  port: RoleBrainDiffPort,
  query: RoleBrainActor & Readonly<{ roleId: string }>,
) {
  if (!validActor(query)) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_diff_forbidden",
        kind: "forbidden",
      }),
      ok: false as const,
    });
  }
  const result = await port.loadRoleBrainDiffWorkspace(query);
  if (result.outcome === "loaded") {
    return Object.freeze({ ok: true as const, workspace: result.workspace });
  }
  return Object.freeze({
    error: Object.freeze(
      result.outcome === "actor_forbidden"
        ? { code: "role_brain_diff_forbidden", kind: "forbidden" }
        : { code: "role_brain_diff_role_not_found", kind: "not_found" },
    ),
    ok: false as const,
  });
}
