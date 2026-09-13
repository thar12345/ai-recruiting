import {
  candidateSignalMaximumChunkRows,
  loadCandidateSignalInputsResultSchema,
  settleCandidateSignalEvaluationsResultSchema,
  type CandidateSignalEvaluationSettlement,
  type LoadCandidateSignalInputsResult,
  type SettleCandidateSignalEvaluationsCommand,
  type SettleCandidateSignalEvaluationsResult,
} from "@provena/contracts";
import {
  candidateRoleTargetForTitle,
  canonicalStrategyJson,
  computeCandidateSignals,
  scoreCandidateReceptivity,
} from "@provena/domain";

export type LoadCandidateSignalInputsCommand = Readonly<{
  afterResultId: string | null;
  correlationId: string;
  expectedGeneration: number;
  includeEmployerFacts: boolean;
  maximumRows: typeof candidateSignalMaximumChunkRows;
  sourcingRunId: string;
}>;

/** Worker-only signal persistence. The database rechecks suppression and arithmetic. */
export interface CandidateSignalsStore {
  readonly loadCandidateSignalInputs: (
    input: LoadCandidateSignalInputsCommand,
  ) => Promise<LoadCandidateSignalInputsResult>;
  readonly settleCandidateSignalEvaluations: (
    input: SettleCandidateSignalEvaluationsCommand,
  ) => Promise<SettleCandidateSignalEvaluationsResult>;
}

export type ComputeCandidateSignalsChunkCommand = Readonly<{
  afterResultId: string | null;
  correlationId: string;
  expectedGeneration: number;
  includeEmployerFacts: boolean;
  sourcingRunId: string;
}>;

/** Identifiers and counts only; no profile, fact or signal crosses this result. */
export type ComputeCandidateSignalsChunkResult =
  | Readonly<{
      computedCount: number;
      insertedCount: number;
      nextAfterResultId: string | null;
      outcome: "advanced" | "completed";
      replayedCount: number;
      skippedCount: number;
    }>
  | Readonly<{
      outcome:
        | "employer_facts_pending"
        | "inactive"
        | "invalid_input"
        | "not_found"
        | "policy_unavailable"
        | "stale"
        | "unavailable";
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/** Repository parsers: a database answer outside the closed contract is an error. */
export function parseLoadCandidateSignalInputsResult(
  value: unknown,
): LoadCandidateSignalInputsResult {
  const parsed = loadCandidateSignalInputsResultSchema.safeParse(value);
  if (!parsed.success) throw new Error("Invalid candidate signal inputs.");
  if (
    parsed.data.outcome === "ready" &&
    new Set(parsed.data.items.map((item) => item.resultId)).size !==
      parsed.data.items.length
  )
    throw new Error("Invalid candidate signal inputs.");
  return parsed.data;
}

export function parseSettleCandidateSignalEvaluationsResult(
  value: unknown,
): SettleCandidateSignalEvaluationsResult {
  const parsed = settleCandidateSignalEvaluationsResultSchema.safeParse(value);
  if (!parsed.success)
    throw new Error("Invalid candidate signal settlement response.");
  return parsed.data;
}

function validCommand(command: ComputeCandidateSignalsChunkCommand): boolean {
  return (
    typeof command === "object" &&
    command !== null &&
    Object.keys(command).sort().join(",") ===
      "afterResultId,correlationId,expectedGeneration,includeEmployerFacts,sourcingRunId" &&
    canonicalUuidPattern.test(command.sourcingRunId) &&
    canonicalUuidPattern.test(command.correlationId) &&
    (command.afterResultId === null ||
      canonicalUuidPattern.test(command.afterResultId)) &&
    Number.isSafeInteger(command.expectedGeneration) &&
    command.expectedGeneration > 0 &&
    typeof command.includeEmployerFacts === "boolean"
  );
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Compute and settle one bounded chunk of receptivity signals. The stored
 * policy checksum is recomputed before use, so a policy whose content drifted
 * from its identity fails closed instead of scoring.
 */
export async function computeCandidateSignalsChunk(
  store: CandidateSignalsStore,
  command: ComputeCandidateSignalsChunkCommand,
): Promise<ComputeCandidateSignalsChunkResult> {
  if (!validCommand(command)) return Object.freeze({ outcome: "unavailable" });
  let loaded: LoadCandidateSignalInputsResult;
  try {
    loaded = await store.loadCandidateSignalInputs({
      afterResultId: command.afterResultId,
      correlationId: command.correlationId,
      expectedGeneration: command.expectedGeneration,
      includeEmployerFacts: command.includeEmployerFacts,
      maximumRows: candidateSignalMaximumChunkRows,
      sourcingRunId: command.sourcingRunId,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
  if (loaded.outcome !== "ready")
    return Object.freeze({ outcome: loaded.outcome });
  if (
    loaded.sourcingRunId !== command.sourcingRunId ||
    loaded.generation !== command.expectedGeneration ||
    (await sha256(canonicalStrategyJson(loaded.policy.content))) !==
      loaded.policy.checksum
  )
    return Object.freeze({ outcome: "unavailable" });

  const roleTarget = candidateRoleTargetForTitle(loaded.roleTitle);
  const inputs = Object.freeze({
    companyEvents: loaded.companyEvents,
    employerFacts: loaded.employerFacts,
    retrievalFlags: loaded.retrievalFlags,
    schemaVersion: 1 as const,
  });
  const evaluations: CandidateSignalEvaluationSettlement[] = [];
  for (const item of loaded.items) {
    const computed = computeCandidateSignals(
      {
        asOfDateUtc: loaded.asOfDateUtc,
        companyEvents: item.companyEvents,
        employerFacts: item.employerFacts,
        retrievalFlags: item.retrievalFlags,
        roleTarget,
        snapshot: item.profile,
      },
      loaded.policy.content,
    );
    if (!computed.ok) return Object.freeze({ outcome: "invalid_input" });
    evaluations.push(
      Object.freeze({
        inputs,
        profileSnapshotId: item.profileSnapshotId,
        receptivityScore: scoreCandidateReceptivity(
          computed.value,
          loaded.policy.content,
        ),
        resultId: item.resultId,
        signalCoverageBp: computed.value.signalCoverageBp,
        signals: Object.freeze({
          flags: computed.value.flags,
          measures: computed.value.measures,
          schemaVersion: computed.value.schemaVersion,
        }),
      }),
    );
  }

  const done = (
    settled: Readonly<{
      insertedCount: number;
      replayedCount: number;
      skippedCount: number;
    }>,
  ): ComputeCandidateSignalsChunkResult =>
    Object.freeze({
      computedCount: evaluations.length,
      insertedCount: settled.insertedCount,
      nextAfterResultId: loaded.nextAfterResultId,
      outcome:
        loaded.nextAfterResultId === null
          ? ("completed" as const)
          : ("advanced" as const),
      replayedCount: settled.replayedCount,
      skippedCount: settled.skippedCount,
    });
  if (evaluations.length === 0)
    return done({ insertedCount: 0, replayedCount: 0, skippedCount: 0 });

  let settled: SettleCandidateSignalEvaluationsResult;
  try {
    settled = await store.settleCandidateSignalEvaluations({
      correlationId: command.correlationId,
      evaluations,
      expectedGeneration: command.expectedGeneration,
      policyChecksum: loaded.policy.checksum,
      policyId: loaded.policy.id,
      schemaVersion: 1,
      sourcingRunId: command.sourcingRunId,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" });
  }
  if (settled.outcome !== "settled")
    return Object.freeze({ outcome: settled.outcome });
  if (
    settled.insertedCount + settled.replayedCount + settled.skippedCount !==
    evaluations.length
  )
    return Object.freeze({ outcome: "unavailable" });
  return done(settled);
}
