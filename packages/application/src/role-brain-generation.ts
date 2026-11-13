import { roleBrainGenerationOutputSchema } from "@provena/contracts";
import {
  groundRoleBrainGeneration,
  type AiRunCost,
  type GroundedRoleBrainDraft,
  type ModelUsage,
} from "@provena/domain";

import {
  priceOpenAiRun,
  systemAiRunClock,
  type AiRunClock,
} from "./ai-run-cost.ts";
import type { RoleBrainActor } from "./role-brain.ts";

export const roleBrainGenerationErrorCodes = [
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
  "role_brain_output_invalid",
  "role_brain_evidence_invalid",
] as const;

export type RoleBrainGenerationErrorCode =
  (typeof roleBrainGenerationErrorCodes)[number];

export type RequestRoleBrainGenerationCommand = RoleBrainActor &
  Readonly<{
    correlationId: string;
    idempotencyKey: string;
    roleId: string;
    transcriptId: string;
  }>;

export type RequestedRoleBrainGeneration = Readonly<{
  aiRunId: string;
  companyId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  transcriptId: string;
  wasReplayed: boolean;
}>;

export type RequestRoleBrainGenerationPortResult =
  | (RequestedRoleBrainGeneration &
      Readonly<{ outcome: "created" | "replayed" }>)
  | Readonly<{
      outcome:
        | "actor_forbidden"
        | "idempotency_conflict"
        | "prompt_unavailable"
        | "role_not_found"
        | "transcript_not_found";
    }>;

export type RoleBrainGenerationClaim = Readonly<{
  aiRunId: string;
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

export type ClaimRoleBrainGenerationPortResult =
  | Readonly<{ outcome: "already_completed" | "not_found" | "stale" }>
  | Readonly<{ claim: RoleBrainGenerationClaim; outcome: "claimed" }>;

export type CompleteRoleBrainGenerationCommand = Readonly<{
  aiRunId: string;
  claimToken: string;
  cost: AiRunCost;
  draft: GroundedRoleBrainDraft;
  inputTokenCount: number;
  jobId: string;
  output: unknown;
  outputTokenCount: number;
  transcriptId: string;
}>;

export type CompleteRoleBrainGenerationPortResult = Readonly<{
  itemCount?: number;
  outcome: "completed" | "not_found" | "replayed" | "stale";
  versionId?: string;
  versionNumber?: number;
}>;

export interface RoleBrainGenerationPort {
  readonly claimRoleBrainGeneration: (
    jobId: string,
    claimToken: string,
  ) => Promise<ClaimRoleBrainGenerationPortResult>;
  readonly completeRoleBrainGeneration: (
    command: CompleteRoleBrainGenerationCommand,
  ) => Promise<CompleteRoleBrainGenerationPortResult>;
  readonly deadLetterRoleBrainGeneration: (
    jobId: string,
  ) => Promise<
    Readonly<{ outcome: "dead_lettered" | "not_found" | "replayed" }>
  >;
  readonly failRoleBrainGeneration: (
    command: Readonly<{
      aiRunId: string;
      claimToken: string;
      errorCode: RoleBrainGenerationErrorCode;
      jobId: string;
      retryable: boolean;
    }>,
  ) => Promise<Readonly<{ outcome: "failed" | "not_found" | "replayed" }>>;
  readonly requestRoleBrainGeneration: (
    command: RequestRoleBrainGenerationCommand,
  ) => Promise<RequestRoleBrainGenerationPortResult>;
}

export type RoleBrainExtractorOutcome =
  | Readonly<{
      inputTokenCount: number;
      outcome: "succeeded";
      output: unknown;
      outputTokenCount: number;
      /** What the provider reported; the command prices it. Null when none. */
      usage: ModelUsage | null;
    }>
  | Readonly<{
      errorCode: RoleBrainGenerationErrorCode;
      outcome: "failed";
      retryable: boolean;
    }>;

export interface RoleBrainExtractorPort {
  readonly extract: (
    request: Readonly<{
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
  ) => Promise<RoleBrainExtractorOutcome>;
}

export type RequestRoleBrainGenerationResult =
  | Readonly<{ generation: RequestedRoleBrainGeneration; ok: true }>
  | Readonly<{
      error: Readonly<{
        code:
          | "role_brain_forbidden"
          | "role_brain_generation_conflict"
          | "role_brain_generation_unavailable"
          | "role_brain_role_not_found"
          | "role_brain_transcript_not_found";
        kind: "conflict" | "forbidden" | "not_found" | "unavailable";
      }>;
      ok: false;
    }>;

export type RunRoleBrainGenerationResult = Readonly<{
  itemCount: number;
  jobId: string;
  outcome:
    | "already_completed"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale";
  versionId: string | null;
  versionNumber: number | null;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

function validRequest(command: RequestRoleBrainGenerationCommand): boolean {
  return Object.values({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    correlationId: command.correlationId,
    idempotencyKey: command.idempotencyKey,
    roleId: command.roleId,
    transcriptId: command.transcriptId,
  }).every((value) => uuidPattern.test(value));
}

export async function requestRoleBrainGeneration(
  port: RoleBrainGenerationPort,
  command: RequestRoleBrainGenerationCommand,
): Promise<RequestRoleBrainGenerationResult> {
  if (!validRequest(command)) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_brain_generation_conflict",
        kind: "conflict",
      }),
      ok: false,
    });
  }
  const result = await port.requestRoleBrainGeneration(command);
  if (result.outcome === "created" || result.outcome === "replayed") {
    return Object.freeze({
      generation: Object.freeze({
        aiRunId: result.aiRunId,
        companyId: result.companyId,
        jobId: result.jobId,
        outboxEventId: result.outboxEventId,
        roleId: result.roleId,
        transcriptId: result.transcriptId,
        wasReplayed: result.wasReplayed,
      }),
      ok: true,
    });
  }

  const errors = {
    actor_forbidden: {
      code: "role_brain_forbidden",
      kind: "forbidden",
    },
    idempotency_conflict: {
      code: "role_brain_generation_conflict",
      kind: "conflict",
    },
    prompt_unavailable: {
      code: "role_brain_generation_unavailable",
      kind: "unavailable",
    },
    role_not_found: {
      code: "role_brain_role_not_found",
      kind: "not_found",
    },
    transcript_not_found: {
      code: "role_brain_transcript_not_found",
      kind: "not_found",
    },
  } as const;
  return Object.freeze({
    error: Object.freeze(errors[result.outcome]),
    ok: false,
  });
}

function safeRunResult(
  jobId: string,
  outcome: RunRoleBrainGenerationResult["outcome"],
  details: Readonly<{
    itemCount?: number;
    versionId?: string;
    versionNumber?: number;
  }> = {},
): RunRoleBrainGenerationResult {
  return Object.freeze({
    itemCount: details.itemCount ?? 0,
    jobId,
    outcome,
    versionId: details.versionId ?? null,
    versionNumber: details.versionNumber ?? null,
  });
}

function evidenceBearingTranscriptLines(
  lines: RoleBrainGenerationClaim["transcript"]["lines"],
): RoleBrainGenerationClaim["transcript"]["lines"] {
  return Object.freeze(lines.filter((line) => line.text.trim() !== ""));
}

/** Run one sensitive extraction attempt; callers must not persist its inputs. */
export async function runRoleBrainGeneration(
  port: RoleBrainGenerationPort,
  extractor: RoleBrainExtractorPort,
  jobId: string,
  claimToken: string,
  clock: AiRunClock = systemAiRunClock,
): Promise<RunRoleBrainGenerationResult> {
  if (!uuidPattern.test(jobId) || !uuidPattern.test(claimToken)) {
    return safeRunResult(jobId, "not_found");
  }
  const claimed = await port.claimRoleBrainGeneration(jobId, claimToken);
  if (claimed.outcome !== "claimed") {
    return safeRunResult(jobId, claimed.outcome);
  }

  const { claim } = claimed;
  const transcriptLines = evidenceBearingTranscriptLines(
    claim.transcript.lines,
  );
  if (transcriptLines.length === 0) {
    await port.failRoleBrainGeneration({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_evidence_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed");
  }
  let extracted: RoleBrainExtractorOutcome;
  try {
    extracted = await extractor.extract({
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
    await port.failRoleBrainGeneration({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: extracted.errorCode,
      jobId,
      retryable: extracted.retryable,
    });
    return safeRunResult(
      jobId,
      extracted.retryable ? "retryable_failure" : "failed",
    );
  }

  const parsed = roleBrainGenerationOutputSchema.safeParse(extracted.output);
  if (!parsed.success) {
    await port.failRoleBrainGeneration({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_output_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed");
  }
  const grounded = groundRoleBrainGeneration(parsed.data, transcriptLines);
  if (!grounded.ok) {
    await port.failRoleBrainGeneration({
      aiRunId: claim.aiRunId,
      claimToken: claim.claimToken,
      errorCode: "role_brain_evidence_invalid",
      jobId,
      retryable: false,
    });
    return safeRunResult(jobId, "failed");
  }

  const completed = await port.completeRoleBrainGeneration({
    aiRunId: claim.aiRunId,
    claimToken: claim.claimToken,
    cost: priceOpenAiRun(claim.model, extracted.usage, clock),
    draft: grounded.value,
    inputTokenCount: extracted.inputTokenCount,
    jobId,
    output: parsed.data,
    outputTokenCount: extracted.outputTokenCount,
    transcriptId: claim.transcript.id,
  });
  if (completed.outcome === "completed" || completed.outcome === "replayed") {
    return safeRunResult(jobId, "completed", completed);
  }
  return safeRunResult(jobId, completed.outcome);
}
