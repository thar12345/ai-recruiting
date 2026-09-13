import {
  classifyStrategyPoolSize,
  strategyCrustdataMappingContractIdV3,
  strategyPoolProbePolicyV1,
  type StrategyPoolProbeAdmission,
  type StrategyPoolProbeOutcome,
} from "@provena/contracts";
import {
  normalizeStrategyContentV3,
  type StrategyContentV3,
  type StrategyFiltersV3,
} from "@provena/domain";

import {
  compileStrategyCrustdataFilters,
  compileStrategyCrustdataRoutes,
  type CompiledStrategyCrustdataFilters,
  type CompiledStrategyCrustdataRoute,
} from "./strategy-crustdata-compiler.ts";
import {
  invokeStrategyGenerator,
  strategyGenerationCompletionResult,
  strategyGenerationErrorIsRetryable,
  strategyGenerationInputFailure,
  strategyGenerationRunResult,
  validateGeneratedStrategyOutput,
  type ExactStrategyGenerationInput,
  type RunStrategyGenerationResult,
  type StrategyGenerationClaim,
  type StrategyGenerationErrorCode,
  type StrategyGenerationInvocationMetadata,
  type StrategyGenerationPoolEvidenceV1,
  type StrategyGenerationStore,
  type StrategyGenerationValidationErrorCode,
  type StrategyGenerator,
} from "./strategy-generation.ts";
import {
  buildStrategyPoolProbeRequest,
  probeStrategyCrustdataRoutes,
  type SettleStrategyPoolProbeCommand,
  type StrategyPoolProbePort,
} from "./strategy-pool-probe.ts";
import type { StrategyPoolProbeSettlement } from "@provena/contracts";

/** A regeneration is attempted at most twice after the first candidate. */
export const strategyGenerationRefinementMaximumIterations = 3 as const;

export type StrategyGenerationCandidateStatus =
  "accepted" | "failed" | "invalid" | "superseded" | "valid";

export type StrategyGenerationRefinementErrorCode =
  StrategyGenerationErrorCode | "provider_call_ambiguous";

export type StrategyGenerationRefinementState =
  | Readonly<{
      aiRunId: string | null;
      aiRunStatus: string | null;
      candidateId: string | null;
      candidateStatus: StrategyGenerationCandidateStatus | null;
      executionAttemptNumber: number;
      iteration: number;
      outcome: "current";
      refinementCycle: number;
    }>
  | Readonly<{ outcome: "claim_lost" }>;

export type RecordStrategyGenerationCandidateCommand =
  StrategyGenerationInvocationMetadata &
    Readonly<{
      aiRunId: string;
      claimToken: string;
      contentChecksum: string | null;
      errorCode: StrategyGenerationRefinementErrorCode | null;
      groundingChecksum: string | null;
      iteration: number;
      jobId: string;
      output: unknown;
      status: "failed" | "invalid" | "valid";
      validationErrorCode: StrategyGenerationValidationErrorCode | null;
    }>;

export type RecordStrategyGenerationCandidateResult =
  | Readonly<{
      candidateId: string;
      iteration: number;
      outcome: "recorded" | "replayed";
    }>
  | Readonly<{ outcome: "claim_lost" | "invalid_input" }>;

export type AdvanceStrategyGenerationRefinementResult =
  | Readonly<{
      aiRunId: string;
      executionAttemptNumber: number;
      iteration: number;
      outcome: "advanced";
    }>
  | Readonly<{
      outcome: "claim_lost" | "limit_reached" | "not_valid" | "stale";
    }>;

export type StrategyGenerationCandidate = Readonly<{
  aiRunId: string;
  candidateId: string;
  contentChecksum: string | null;
  groundingChecksum: string | null;
  iteration: number;
  output: unknown;
  routeCount: number | null;
  status: StrategyGenerationCandidateStatus;
}> &
  StrategyGenerationInvocationMetadata;

export type LoadStrategyGenerationCandidateResult =
  | Readonly<{ candidate: StrategyGenerationCandidate; outcome: "loaded" }>
  | Readonly<{ outcome: "claim_lost" | "not_found" }>;

export type SupersedeStrategyGenerationCandidatesResult =
  | Readonly<{ outcome: "superseded"; supersededCount: number }>
  | Readonly<{ outcome: "claim_lost" | "not_found" }>;

export type AdmitStrategyCandidatePoolProbeCommand = Readonly<{
  asOfDateUtc: string;
  candidateId: string;
  claimToken: string;
  compilerId: string;
  correlationId: string;
  filterHash: string;
  jobClaimToken: string;
  jobId: string;
  mappingContractId: string;
  requestHash: string;
  routeId: string | null;
}>;

export type LoadStrategyCandidatePoolEvidenceResult =
  | Readonly<{
      outcome: "loaded";
      routes: readonly Readonly<{
        routeId: string | null;
        totalCount: number | null;
      }>[];
    }>
  | Readonly<{ outcome: "claim_lost" | "not_found" }>;

/** A route pool refinement counted, or one it could not count in its budget. */
export type StrategyGenerationRoutePoolState = "measured" | "unmeasured";

export type RecordStrategyGenerationRoutePoolsResult =
  | Readonly<{
      outcome: "recorded";
      routes: readonly Readonly<{
        poolState: StrategyGenerationRoutePoolState;
        routeId: string | null;
        totalCount: number | null;
      }>[];
    }>
  | Readonly<{ outcome: "claim_lost" | "not_found" }>;

type CandidateRouteRequest = Readonly<{
  requestHash: string;
  routeId: string | null;
}>;

export interface StrategyGenerationRefinementStore extends StrategyGenerationStore {
  readonly loadStrategyGenerationRefinement: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<StrategyGenerationRefinementState>;
  readonly recordStrategyGenerationCandidate: (
    command: RecordStrategyGenerationCandidateCommand,
  ) => Promise<RecordStrategyGenerationCandidateResult>;
  readonly advanceStrategyGenerationRefinement: (
    command: Readonly<{
      claimToken: string;
      correlationId: string;
      jobId: string;
    }>,
  ) => Promise<AdvanceStrategyGenerationRefinementResult>;
  readonly loadStrategyGenerationCandidate: (
    command: Readonly<{
      candidateId: string;
      claimToken: string;
      jobId: string;
    }>,
  ) => Promise<LoadStrategyGenerationCandidateResult>;
  readonly supersedeStrategyGenerationCandidates: (
    command: Readonly<{
      acceptedCandidateId: string;
      claimToken: string;
      jobId: string;
    }>,
  ) => Promise<SupersedeStrategyGenerationCandidatesResult>;
  readonly admitStrategyCandidatePoolProbe: (
    command: AdmitStrategyCandidatePoolProbeCommand,
  ) => Promise<StrategyPoolProbeAdmission>;
  readonly settleStrategyPoolProbe: (
    command: SettleStrategyPoolProbeCommand,
  ) => Promise<StrategyPoolProbeSettlement>;
  readonly loadStrategyCandidatePoolEvidence: (
    command: Readonly<{
      candidateId: string;
      claimToken: string;
      jobId: string;
      routes: readonly CandidateRouteRequest[];
    }>,
  ) => Promise<LoadStrategyCandidatePoolEvidenceResult>;
  /**
   * Freeze each route's pool state for the candidate about to be persisted,
   * from durable probe rows keyed by the exact request identity.
   */
  readonly recordStrategyGenerationRoutePools: (
    command: Readonly<{
      candidateId: string;
      claimToken: string;
      jobId: string;
      routes: readonly CandidateRouteRequest[];
    }>,
  ) => Promise<RecordStrategyGenerationRoutePoolsResult>;
  /**
   * Fail the job with its last refusal's closed codes, read from durable
   * candidate rows, once no candidate of the cycle was valid.
   */
  readonly failStrategyGenerationAfterRefusals: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<FailStrategyGenerationAfterRefusalsResult>;
}

export type FailStrategyGenerationAfterRefusalsResult =
  | Readonly<{
      errorCode: StrategyGenerationRefinementErrorCode;
      outcome: "failed";
      validationErrorCode: StrategyGenerationValidationErrorCode | null;
    }>
  | Readonly<{ outcome: "claim_lost" | "not_refused" }>;

export type StrategyGenerationCandidateCommand = Readonly<{
  claimToken: string;
  companyId: string;
  correlationId: string;
  iteration: number;
  jobId: string;
  outboxEventId: string;
  /**
   * The latest valid candidate a regeneration refines: null for iteration 0,
   * and for a retry after a refused candidate when none was valid.
   */
  previousCandidateId: string | null;
  /** The refusal a retry follows, or null. */
  previousRefusal: Readonly<{
    iteration: number;
    validationErrorCode: StrategyGenerationValidationErrorCode;
  }> | null;
  roleId: string;
  workflowRunId: string;
}>;

/** Identifiers, counts and closed codes only; no content crosses a step. */
export type StrategyGenerationCandidateStepResult =
  | Readonly<{
      candidateId: string;
      iteration: number;
      outcome: "candidate";
      routeCount: number;
    }>
  | Readonly<{
      iteration: number;
      outcome: "rejected";
      reason:
        | "ambiguous_call"
        | "invalid_output"
        | "not_refined"
        | "provider_failure";
      /** The closed validation code of an invalid output, when known. */
      validationErrorCode: StrategyGenerationValidationErrorCode | null;
    }>
  | Readonly<{ outcome: "finished"; result: RunStrategyGenerationResult }>
  | Readonly<{ outcome: "retry_later" }>;

export type StrategyCandidatePoolRoute = Readonly<{
  band: "too_broad" | "too_narrow" | "unavailable" | "within_range";
  /**
   * A `company_cohort` route's count is its person template before a Run
   * resolves the cohort: an upper bound, so only too narrow is conclusive.
   */
  kind: CompiledStrategyCrustdataRoute["kind"];
  outcome: StrategyPoolProbeOutcome;
  routeId: string | null;
  totalCount: number | null;
}>;

export type StrategyCandidatePoolStepResult = Readonly<{
  outcome: "measured" | "stale" | "unavailable" | "waiting";
  /**
   * The longest provider cooldown a probe in this step reported. Settlement
   * holds the shared Search permit for it, so the next route waits that long.
   */
  retryAfterMs: number | null;
  routes: readonly StrategyCandidatePoolRoute[];
  withinRange: boolean;
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const closedCodePattern = /^[a-z][a-z0-9_]{0,79}$/u;

const unknownUsage: StrategyGenerationInvocationMetadata = Object.freeze({
  inputTokenCount: 0,
  outputTokenCount: 0,
  providerResponseId: null,
  usageMeasurementStatus: "unknown",
});

function validCommand(command: StrategyGenerationCandidateCommand): boolean {
  return (
    uuidPattern.test(command.claimToken) &&
    uuidPattern.test(command.companyId) &&
    uuidPattern.test(command.correlationId) &&
    uuidPattern.test(command.jobId) &&
    uuidPattern.test(command.outboxEventId) &&
    uuidPattern.test(command.roleId) &&
    Number.isSafeInteger(command.iteration) &&
    command.iteration >= 0 &&
    command.iteration < strategyGenerationRefinementMaximumIterations &&
    (command.iteration > 0 ||
      (command.previousCandidateId === null &&
        command.previousRefusal === null)) &&
    (command.previousCandidateId === null ||
      uuidPattern.test(command.previousCandidateId)) &&
    (command.previousRefusal === null ||
      (Number.isSafeInteger(command.previousRefusal.iteration) &&
        command.previousRefusal.iteration >= 0 &&
        command.previousRefusal.iteration < command.iteration &&
        closedCodePattern.test(command.previousRefusal.validationErrorCode))) &&
    command.workflowRunId.trim() === command.workflowRunId &&
    command.workflowRunId.length >= 1 &&
    command.workflowRunId.length <= 255
  );
}

function utcDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function usageOf(
  metadata: StrategyGenerationInvocationMetadata,
): StrategyGenerationInvocationMetadata {
  return Object.freeze({
    inputTokenCount: metadata.inputTokenCount,
    outputTokenCount: metadata.outputTokenCount,
    providerResponseId: metadata.providerResponseId,
    usageMeasurementStatus: metadata.usageMeasurementStatus,
  });
}

type CompiledCandidateRoutes = Readonly<{
  compiled: CompiledStrategyCrustdataFilters;
  criteria: StrategyContentV3["criteria"];
  hardConstraints: StrategyFiltersV3["hardConstraints"];
  routes: readonly CompiledStrategyCrustdataRoute[];
}>;

/**
 * The hard_exclude and penalty criteria of a recorded candidate with the
 * source keys its grounding cites for each, in criterion order.
 */
function candidateCoverageCriteria(
  candidate: StrategyGenerationCandidate,
  criteria: StrategyContentV3["criteria"],
): NonNullable<StrategyGenerationPoolEvidenceV1["coverageCriteria"]> {
  const grounding = (candidate.output as Readonly<{ grounding?: unknown }>)
    .grounding;
  const entries =
    typeof grounding === "object" &&
    grounding !== null &&
    Array.isArray((grounding as { entries?: unknown }).entries)
      ? ((grounding as { entries: readonly unknown[] }).entries as readonly {
          block?: unknown;
          itemKey?: unknown;
          sources?: unknown;
        }[])
      : [];
  return Object.freeze(
    criteria.items
      .filter((criterion) => criterion.effect !== "positive")
      .map((criterion) => {
        const sourceKeys = new Set<string>();
        for (const entry of entries) {
          if (
            entry.block !== "criteria" ||
            entry.itemKey !== criterion.id ||
            !Array.isArray(entry.sources)
          ) {
            continue;
          }
          for (const source of entry.sources as readonly {
            sourceKey?: unknown;
          }[]) {
            if (typeof source.sourceKey === "string") {
              sourceKeys.add(source.sourceKey);
            }
          }
        }
        return Object.freeze({
          criterion,
          sourceKeys: Object.freeze([...sourceKeys].sort()),
        });
      }),
  );
}

/** Compile a recorded candidate's Filters V3 routes at one UTC date. */
async function compileCandidateRoutes(
  candidate: StrategyGenerationCandidate,
  asOfDateUtc: string,
): Promise<CompiledCandidateRoutes | null> {
  const output = candidate.output;
  if (typeof output !== "object" || output === null) return null;
  const content = normalizeStrategyContentV3(
    (output as Readonly<{ content?: unknown }>).content,
  );
  if (!content.ok) return null;
  const compiled = await compileStrategyCrustdataFilters({
    asOfDateUtc,
    filters: content.value.filters,
    mappingContractId: strategyCrustdataMappingContractIdV3,
  });
  if (!compiled.ok) return null;
  const routes = await compileStrategyCrustdataRoutes({
    compiled: compiled.value,
    filters: content.value.filters,
  });
  if (!routes.ok || routes.value.length !== candidate.routeCount) return null;
  return Object.freeze({
    compiled: compiled.value,
    criteria: content.value.criteria,
    hardConstraints: content.value.filters.hardConstraints,
    routes: routes.value,
  });
}

function bandOf(totalCount: number | null): StrategyCandidatePoolRoute["band"] {
  return totalCount === null
    ? "unavailable"
    : classifyStrategyPoolSize(totalCount);
}

/** Each compiled route's exact probe request identity, in route order. */
async function candidateRouteRequests(
  compiled: CompiledCandidateRoutes,
): Promise<readonly CandidateRouteRequest[]> {
  const requests: CandidateRouteRequest[] = [];
  for (const route of compiled.routes) {
    const { requestHash } = await buildStrategyPoolProbeRequest({
      compilerId: compiled.compiled.compilerId,
      mappingContractId: compiled.compiled.mappingContractId,
      wireFilter: route.wireFilter,
    });
    requests.push(Object.freeze({ requestHash, routeId: route.childId }));
  }
  return Object.freeze(requests);
}

/**
 * Measured counts of a candidate's routes, reloaded from durable probe rows by
 * each route's exact request identity. Null when no route can be described.
 */
export async function loadStrategyGenerationPoolEvidence(
  store: StrategyGenerationRefinementStore,
  command: Readonly<{
    candidateId: string;
    claimToken: string;
    iteration: number;
    jobId: string;
    now: Date;
  }>,
): Promise<StrategyGenerationPoolEvidenceV1 | null> {
  const loaded = await store.loadStrategyGenerationCandidate({
    candidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome !== "loaded" || loaded.candidate.status !== "valid") {
    return null;
  }
  const compiled = await compileCandidateRoutes(
    loaded.candidate,
    utcDate(command.now),
  );
  if (compiled === null) return null;
  const coverageCriteria = candidateCoverageCriteria(
    loaded.candidate,
    compiled.criteria,
  );
  const evidence = await store.loadStrategyCandidatePoolEvidence({
    candidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
    routes: await candidateRouteRequests(compiled),
  });
  if (
    evidence.outcome !== "loaded" ||
    evidence.routes.length !== compiled.routes.length ||
    evidence.routes.some(
      (route, index) => route.routeId !== compiled.routes[index]!.childId,
    )
  ) {
    return null;
  }
  return Object.freeze({
    ...(coverageCriteria.length === 0 ? {} : { coverageCriteria }),
    hardConstraints: compiled.hardConstraints,
    iteration: command.iteration,
    routes: Object.freeze(
      compiled.routes.map((route, index) => {
        const totalCount = evidence.routes[index]!.totalCount;
        return Object.freeze({
          band: bandOf(totalCount),
          ...(route.cohort === null ? {} : { companyCohort: route.cohort }),
          intent: route.intent,
          kind: route.kind,
          routeId: route.childId,
          totalCount,
        });
      }),
    ),
    schemaVersion: 1 as const,
    targetRange: Object.freeze({
      maximum: strategyPoolProbePolicyV1.broadPoolAbove,
      minimum: strategyPoolProbePolicyV1.narrowPoolBelow,
    }),
  });
}

async function replayRecordedCandidate(
  store: StrategyGenerationRefinementStore,
  command: StrategyGenerationCandidateCommand,
  candidateId: string,
): Promise<StrategyGenerationCandidateStepResult> {
  const loaded = await store.loadStrategyGenerationCandidate({
    candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome !== "loaded") {
    return Object.freeze({
      outcome: "finished",
      result: strategyGenerationRunResult(command.jobId, "stale"),
    });
  }
  const candidate = loaded.candidate;
  return candidate.status === "valid" && candidate.routeCount !== null
    ? Object.freeze({
        candidateId: candidate.candidateId,
        iteration: candidate.iteration,
        outcome: "candidate",
        routeCount: candidate.routeCount,
      })
    : Object.freeze({
        iteration: candidate.iteration,
        outcome: "rejected",
        reason:
          candidate.status === "invalid"
            ? "invalid_output"
            : "provider_failure",
        validationErrorCode: null,
      });
}

/** Fail the job through the attempt `aiRunId` that is still processing. */
async function failCandidateJob(
  store: StrategyGenerationRefinementStore,
  command: StrategyGenerationCandidateCommand,
  aiRunId: string,
  failure: StrategyGenerationInvocationMetadata &
    Readonly<{ errorCode: StrategyGenerationErrorCode }>,
  validationErrorCode: StrategyGenerationValidationErrorCode | null,
): Promise<StrategyGenerationCandidateStepResult> {
  const failed = await store.failStrategyGeneration({
    aiRunId,
    claimToken: command.claimToken,
    errorCode: failure.errorCode,
    inputTokenCount: failure.inputTokenCount,
    jobId: command.jobId,
    outputTokenCount: failure.outputTokenCount,
    providerResponseId: failure.providerResponseId,
    retryable: strategyGenerationErrorIsRetryable(failure.errorCode),
    usageMeasurementStatus: failure.usageMeasurementStatus,
    validationErrorCode,
  });
  return Object.freeze({
    outcome: "finished",
    result: strategyGenerationRunResult(
      command.jobId,
      failed.outcome === "claim_lost"
        ? "stale"
        : failed.outcome === "retry_scheduled"
          ? "retryable_failure"
          : "failed",
      { validationErrorCode },
    ),
  });
}

async function rejectRegeneration(
  store: StrategyGenerationRefinementStore,
  command: StrategyGenerationCandidateCommand,
  aiRunId: string,
  rejection: StrategyGenerationInvocationMetadata &
    Readonly<{
      errorCode: StrategyGenerationRefinementErrorCode;
      reason: "ambiguous_call" | "invalid_output" | "provider_failure";
      validationErrorCode: StrategyGenerationValidationErrorCode | null;
    }>,
): Promise<StrategyGenerationCandidateStepResult> {
  const recorded = await store.recordStrategyGenerationCandidate({
    ...usageOf(rejection),
    aiRunId,
    claimToken: command.claimToken,
    contentChecksum: null,
    errorCode: rejection.errorCode,
    groundingChecksum: null,
    iteration: command.iteration,
    jobId: command.jobId,
    output: null,
    status: rejection.validationErrorCode === null ? "failed" : "invalid",
    validationErrorCode: rejection.validationErrorCode,
  });
  if (
    recorded.outcome === "claim_lost" ||
    recorded.outcome === "invalid_input"
  ) {
    return Object.freeze({
      outcome: "finished",
      result: strategyGenerationRunResult(command.jobId, "stale"),
    });
  }
  return Object.freeze({
    iteration: command.iteration,
    outcome: "rejected",
    reason: rejection.reason,
    validationErrorCode: rejection.validationErrorCode,
  });
}

/**
 * Generate and record candidate `iteration`. Iteration 0 claims the job and
 * fails it exactly as a single generation would; a regeneration starts a new
 * execution attempt only from the latest valid candidate, receives that
 * candidate's pool evidence, and records every outcome without ending the job.
 * A model call whose attempt may have dispatched is never made again.
 */
export async function generateStrategyCandidate(
  ports: Readonly<{
    generator: StrategyGenerator;
    now: () => Date;
    store: StrategyGenerationRefinementStore;
  }>,
  command: StrategyGenerationCandidateCommand,
): Promise<StrategyGenerationCandidateStepResult> {
  const finished = (
    outcome: RunStrategyGenerationResult["outcome"],
  ): StrategyGenerationCandidateStepResult =>
    Object.freeze({
      outcome: "finished",
      result: strategyGenerationRunResult(command.jobId, outcome),
    });
  if (!validCommand(command)) return finished("not_found");
  const { store } = ports;
  const state = await store.loadStrategyGenerationRefinement({
    claimToken: command.claimToken,
    jobId: command.jobId,
  });

  let aiRunId: string;
  let claim: StrategyGenerationClaim | null = null;
  let poolEvidence: StrategyGenerationPoolEvidenceV1 | undefined;
  if (command.iteration === 0) {
    if (state.outcome === "current") {
      if (state.iteration === 0 && state.candidateId !== null) {
        return replayRecordedCandidate(store, command, state.candidateId);
      }
      // This claim's first call may already have dispatched. Like a busy
      // single generation, wait for the lease to expire rather than call again.
      return Object.freeze({ outcome: "retry_later" });
    }
    const claimed = await store.claimStrategyGeneration({
      claimToken: command.claimToken,
      correlationId: command.correlationId,
      jobId: command.jobId,
      leaseSeconds: 120,
      outboxEventId: command.outboxEventId,
      workflowRunId: command.workflowRunId,
    });
    if (claimed.outcome === "replayed") {
      return Object.freeze({
        outcome: "finished",
        result: strategyGenerationRunResult(command.jobId, "completed", {
          versionId: claimed.versionId,
        }),
      });
    }
    if (claimed.outcome !== "claimed") {
      const mapped = {
        already_terminal: "already_terminal",
        busy: "busy",
        cancelled: "cancelled",
        not_found: "not_found",
        prompt_retired: "failed",
        stale_input: "stale",
      } as const;
      return finished(mapped[claimed.outcome]);
    }
    claim = claimed.claim;
    aiRunId = claimed.claim.aiRunId;
  } else {
    if (state.outcome !== "current") return finished("stale");
    if (state.iteration === command.iteration) {
      if (state.candidateId !== null) {
        return replayRecordedCandidate(store, command, state.candidateId);
      }
      if (state.aiRunId === null || state.aiRunStatus !== "processing") {
        return finished("stale");
      }
      return rejectRegeneration(store, command, state.aiRunId, {
        ...unknownUsage,
        errorCode: "provider_call_ambiguous",
        reason: "ambiguous_call",
        validationErrorCode: null,
      });
    }
    const notRefined: StrategyGenerationCandidateStepResult = Object.freeze({
      iteration: command.iteration,
      outcome: "rejected",
      reason: "not_refined",
      validationErrorCode: null,
    });
    // A regeneration follows the valid candidate it refines. A retry follows
    // a refused candidate and refines the latest valid candidate of the cycle
    // when there is one, otherwise it generates afresh.
    if (
      state.iteration !== command.iteration - 1 ||
      state.candidateId === null ||
      (state.candidateStatus === "valid"
        ? state.candidateId !== command.previousCandidateId ||
          command.previousRefusal !== null
        : state.candidateStatus !== "invalid" ||
          (command.previousRefusal !== null &&
            command.previousRefusal.iteration !== state.iteration))
    ) {
      return notRefined;
    }
    let evidence: StrategyGenerationPoolEvidenceV1 | undefined;
    if (command.previousCandidateId !== null) {
      const loadedEvidence = await loadStrategyGenerationPoolEvidence(store, {
        candidateId: command.previousCandidateId,
        claimToken: command.claimToken,
        iteration: command.iteration,
        jobId: command.jobId,
        now: ports.now(),
      });
      if (
        loadedEvidence === null ||
        loadedEvidence.routes.every((route) => route.totalCount === null)
      ) {
        return notRefined;
      }
      evidence = loadedEvidence;
    }
    const advanced = await store.advanceStrategyGenerationRefinement({
      claimToken: command.claimToken,
      correlationId: command.correlationId,
      jobId: command.jobId,
    });
    if (advanced.outcome === "claim_lost") return finished("stale");
    if (advanced.outcome !== "advanced") return notRefined;
    if (advanced.iteration !== command.iteration) return finished("stale");
    aiRunId = advanced.aiRunId;
    poolEvidence = evidence;
  }

  const loaded = await store.loadStrategyGenerationInput({
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  // No call of this cycle can load the input either, so the job fails with
  // the closed cause through the attempt that is processing now.
  if (loaded.outcome === "input_invalid") {
    return failCandidateJob(
      store,
      command,
      aiRunId,
      { ...unknownUsage, errorCode: "strategy_input_invalid" },
      null,
    );
  }
  if (loaded.outcome !== "loaded") {
    return finished(loaded.outcome === "not_found" ? "not_found" : "stale");
  }
  const inputFailure = await strategyGenerationInputFailure(
    loaded.input,
    command,
  );
  if (inputFailure !== null) {
    return claim !== null
      ? failCandidateJob(
          store,
          command,
          claim.aiRunId,
          { ...unknownUsage, errorCode: "strategy_sources_invalid" },
          inputFailure,
        )
      : rejectRegeneration(store, command, aiRunId, {
          ...unknownUsage,
          errorCode: "strategy_sources_invalid",
          reason: "invalid_output",
          validationErrorCode: inputFailure,
        });
  }
  const input: ExactStrategyGenerationInput = Object.freeze({
    ...loaded.input,
    ...(poolEvidence === undefined ? {} : { poolEvidence }),
    ...(command.iteration === 0 || command.previousRefusal === null
      ? {}
      : { previousRefusal: command.previousRefusal }),
  });
  const generated = await invokeStrategyGenerator(ports.generator, input);
  if (generated.outcome === "failed") {
    return claim !== null
      ? failCandidateJob(store, command, claim.aiRunId, generated, null)
      : rejectRegeneration(store, command, aiRunId, {
          ...generated,
          reason: "provider_failure",
          validationErrorCode: null,
        });
  }
  const validated = await validateGeneratedStrategyOutput(
    input,
    generated.output,
  );
  if (!validated.ok) {
    // A refused output, first or later, is recorded with its closed code and
    // never ends the job here: the workflow retries it within the refinement
    // budget and fails the job only when no candidate was valid.
    return rejectRegeneration(store, command, aiRunId, {
      ...generated,
      errorCode: validated.errorCode,
      reason: "invalid_output",
      validationErrorCode: validated.validationErrorCode,
    });
  }

  if (
    claim !== null &&
    input.strategy.mappingContractId !== strategyCrustdataMappingContractIdV3
  ) {
    // Only executable Filters V3 routes can be measured: persist directly.
    const heartbeat = await store.heartbeatStrategyGeneration({
      claimToken: command.claimToken,
      jobId: command.jobId,
      leaseSeconds: 120,
    });
    if (heartbeat.outcome !== "extended") return finished("stale");
    const completed = await store.completeStrategyGeneration({
      ...usageOf(generated),
      aiRunId: claim.aiRunId,
      claimToken: command.claimToken,
      contentChecksum: validated.contentChecksum,
      groundingChecksum: validated.groundingChecksum,
      jobId: command.jobId,
      output: validated.output,
    });
    return Object.freeze({
      outcome: "finished",
      result: strategyGenerationCompletionResult(
        command.jobId,
        completed,
        validated.warningCodes,
      ),
    });
  }

  const recorded = await store.recordStrategyGenerationCandidate({
    ...usageOf(generated),
    aiRunId,
    claimToken: command.claimToken,
    contentChecksum: validated.contentChecksum,
    errorCode: null,
    groundingChecksum: validated.groundingChecksum,
    iteration: command.iteration,
    jobId: command.jobId,
    output: validated.output,
    status: "valid",
    validationErrorCode: null,
  });
  if (recorded.outcome === "recorded" || recorded.outcome === "replayed") {
    const content = normalizeStrategyContentV3(validated.output.content);
    return Object.freeze({
      candidateId: recorded.candidateId,
      iteration: recorded.iteration,
      outcome: "candidate",
      routeCount: content.ok ? (content.value.filters.routes?.length ?? 1) : 1,
    });
  }
  if (recorded.outcome === "claim_lost") return finished("stale");
  // The database refused content the application accepted.
  return claim !== null
    ? failCandidateJob(
        store,
        command,
        claim.aiRunId,
        { ...generated, errorCode: "strategy_output_invalid" },
        "strategy_generation_envelope_invalid",
      )
    : rejectRegeneration(store, command, aiRunId, {
        ...generated,
        errorCode: "strategy_output_invalid",
        reason: "invalid_output",
        validationErrorCode: "strategy_generation_envelope_invalid",
      });
}

/**
 * End a refinement cycle whose every candidate was refused: the job fails
 * with the last refusal's closed codes, which the database reads from its own
 * candidate rows.
 */
export async function failStrategyGenerationAfterRefusals(
  store: StrategyGenerationRefinementStore,
  command: Readonly<{ claimToken: string; jobId: string }>,
): Promise<RunStrategyGenerationResult> {
  if (!uuidPattern.test(command.claimToken) || !uuidPattern.test(command.jobId))
    return strategyGenerationRunResult(command.jobId, "not_found");
  const failed = await store.failStrategyGenerationAfterRefusals(command);
  return failed.outcome === "failed"
    ? strategyGenerationRunResult(command.jobId, "failed", {
        validationErrorCode: failed.validationErrorCode,
      })
    : strategyGenerationRunResult(command.jobId, "stale");
}

/**
 * Count every route of one valid candidate with the fenced `limit: 1` probe.
 * A waiting admission is reported so the workflow can sleep outside a step.
 */
export async function probeStrategyCandidatePools(
  ports: Readonly<{
    newClaimToken: () => string;
    now: () => Date;
    provider: StrategyPoolProbePort;
    store: StrategyGenerationRefinementStore;
  }>,
  command: Readonly<{
    candidateId: string;
    claimToken: string;
    correlationId: string;
    jobId: string;
  }>,
): Promise<StrategyCandidatePoolStepResult> {
  const closed = (
    outcome: StrategyCandidatePoolStepResult["outcome"],
  ): StrategyCandidatePoolStepResult =>
    Object.freeze({
      outcome,
      retryAfterMs: null,
      routes: Object.freeze([]),
      withinRange: false,
    });
  let retryAfterMs: number | null = null;
  const { store } = ports;
  const heartbeat = await store.heartbeatStrategyGeneration({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
  });
  if (heartbeat.outcome !== "extended") return closed("stale");
  const loaded = await store.loadStrategyGenerationCandidate({
    candidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome !== "loaded") return closed("stale");
  if (loaded.candidate.status !== "valid") return closed("unavailable");
  const asOfDateUtc = utcDate(ports.now());
  const compiled = await compileCandidateRoutes(loaded.candidate, asOfDateUtc);
  if (compiled === null) return closed("unavailable");
  const results = await probeStrategyCrustdataRoutes(compiled, {
    admit: ({ claimToken, filterHash, requestHash, route }) =>
      store.admitStrategyCandidatePoolProbe({
        asOfDateUtc,
        candidateId: command.candidateId,
        claimToken,
        compilerId: compiled.compiled.compilerId,
        correlationId: command.correlationId,
        filterHash,
        jobClaimToken: command.claimToken,
        jobId: command.jobId,
        mappingContractId: compiled.compiled.mappingContractId,
        requestHash,
        routeId: route.childId,
      }),
    newClaimToken: ports.newClaimToken,
    provider: ports.provider,
    settle: (settlement) => {
      const cooldown = settlement.observation.retryAfterMs;
      if (cooldown !== null && cooldown > (retryAfterMs ?? 0)) {
        retryAfterMs = cooldown;
      }
      return store.settleStrategyPoolProbe(settlement);
    },
  });
  const routes = compiled.routes.map((route, index) => {
    const result = results[index];
    const totalCount =
      result?.outcome === "estimated" ? (result.totalCount ?? null) : null;
    return Object.freeze({
      band: bandOf(totalCount),
      kind: route.kind,
      outcome: result?.outcome ?? ("unavailable" as const),
      routeId: route.childId,
      totalCount,
    });
  });
  const outcome: StrategyCandidatePoolStepResult["outcome"] = routes.every(
    (route) => route.totalCount !== null,
  )
    ? "measured"
    : routes.some(
          (route) => route.outcome === "stale" || route.outcome === "forbidden",
        )
      ? "stale"
      : routes.some((route) => route.outcome === "waiting")
        ? "waiting"
        : "unavailable";
  return Object.freeze({
    outcome,
    retryAfterMs,
    routes: Object.freeze(routes),
    withinRange:
      outcome === "measured" &&
      routes.every((route) => route.band === "within_range"),
  });
}

/**
 * Persist one valid candidate as the Strategy version: its route pool states
 * are frozen first, so a route refinement could not count stays visible as
 * unmeasured; every other valid candidate of the cycle is superseded, then the
 * reviewed completion boundary re-validates and writes it with the
 * candidate's own AI run.
 */
export async function completeStrategyGenerationCandidate(
  store: StrategyGenerationRefinementStore,
  command: Readonly<{
    candidateId: string;
    claimToken: string;
    companyId: string;
    jobId: string;
    /** The probe date: route request identities depend on it. */
    now: Date;
    roleId: string;
  }>,
): Promise<RunStrategyGenerationResult> {
  const loaded = await store.loadStrategyGenerationCandidate({
    candidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome !== "loaded" || loaded.candidate.status !== "valid") {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const input = await store.loadStrategyGenerationInput({
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (input.outcome !== "loaded") {
    return strategyGenerationRunResult(
      command.jobId,
      input.outcome === "not_found" ? "not_found" : "stale",
    );
  }
  const validated = await validateGeneratedStrategyOutput(
    input.input,
    loaded.candidate.output,
  );
  if (
    !validated.ok ||
    validated.contentChecksum !== loaded.candidate.contentChecksum ||
    validated.groundingChecksum !== loaded.candidate.groundingChecksum
  ) {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const compiled = await compileCandidateRoutes(
    loaded.candidate,
    utcDate(command.now),
  );
  if (compiled === null) {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const pools = await store.recordStrategyGenerationRoutePools({
    candidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
    routes: await candidateRouteRequests(compiled),
  });
  if (pools.outcome !== "recorded") {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const superseded = await store.supersedeStrategyGenerationCandidates({
    acceptedCandidateId: command.candidateId,
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (superseded.outcome !== "superseded") {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const heartbeat = await store.heartbeatStrategyGeneration({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
  });
  if (heartbeat.outcome !== "extended") {
    return strategyGenerationRunResult(command.jobId, "stale");
  }
  const completed = await store.completeStrategyGeneration({
    ...usageOf(loaded.candidate),
    aiRunId: loaded.candidate.aiRunId,
    claimToken: command.claimToken,
    contentChecksum: validated.contentChecksum,
    groundingChecksum: validated.groundingChecksum,
    jobId: command.jobId,
    output: validated.output,
  });
  return strategyGenerationCompletionResult(
    command.jobId,
    completed,
    validated.warningCodes,
  );
}
