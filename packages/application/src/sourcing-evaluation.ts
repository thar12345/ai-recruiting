import {
  buildSourcingEvaluationInput,
  buildSourcingEvaluationInputV2,
  canonicalStrategyJson,
  classifyStrategyCriterionEvidence,
  evaluateSourcingAssessment,
  isSourcingScoringFailureSubCode,
  isSourcingScoringRetryableFailureSubCode,
  isStrategyCriterionEvidenceClassifierVersion,
  sourcingEvaluationInputMaximumUtf8Bytes,
  sourcingEvaluationInputTokenReservation,
  sourcingScoringRequestLimits,
  type BuildSourcingEvaluationInputResult,
  type SourcingScoringRequestLimits,
  type SourcingCriterionEvidenceScope,
  type SourcingEvaluationInput as DomainSourcingEvaluationInput,
  type SourcingEvaluationModelOutput,
  type SourcingEvaluationRetrievalContext,
  type SourcingProfessionalSnapshotForEvaluation,
  type SourcingScoringFailureSubCode,
  type SourcingScoringResult,
  type SourcingScoringRetryableFailureSubCode,
  type StrategyCriteriaV1,
  type StrategyCriterionEvidenceKind,
} from "@provena/domain";

export const sourcingCandidateScoringModel = "gpt-5.6-terra" as const;

export type CandidateScoringInvocationMetadata = Readonly<{
  inputTokenCount: number | null;
  outputTokenCount: number | null;
  providerResponseId: string | null;
  usageMeasurementStatus: "measured" | "unknown";
}>;

export type CandidateScoringErrorCode =
  | "input_too_large"
  | "provider_authentication_failed"
  | "provider_credits_exhausted"
  | "provider_incomplete"
  | "provider_not_configured"
  | "provider_permission_denied"
  | "provider_rate_limited"
  | "provider_refused"
  | "provider_timeout"
  | "provider_unavailable"
  | "provider_unknown_failure"
  | "sourcing_scoring_output_invalid";

export type CandidateScoringPrompt = Readonly<{
  id: string;
  model: string;
  outputSchema: unknown;
  schemaHash: string;
  schemaVersion: 1;
  template: string;
}>;

export type CandidateScoringRequest = Readonly<{
  completeEnvelopeUtf8ByteCount: number;
  inputCanonicalJson: string;
  /** The output cap and deadline the attempt's pinned cost policy reviewed. */
  limits: SourcingScoringRequestLimits;
  prompt: CandidateScoringPrompt;
}>;

/** The closed cause an adapter can report beside its error code. */
export type CandidateScoringFailureCause = Extract<
  SourcingScoringFailureSubCode,
  | "provider_connection_lost"
  | "provider_connection_not_established"
  | "provider_http_conflict"
  | "provider_http_server_error"
  | "provider_response_server_error"
  | "provider_output_token_limit"
  | "provider_deadline_exceeded"
  | "scorer_threw"
  | "sourcing_scoring_output_not_json"
  | "sourcing_scoring_output_schema_invalid"
  | "sourcing_scoring_output_shape_invalid"
>;

export type CandidateScoringOutcome =
  | (CandidateScoringInvocationMetadata &
      Readonly<{
        dispatched: true;
        outcome: "succeeded";
        output: SourcingEvaluationModelOutput;
      }>)
  | (CandidateScoringInvocationMetadata &
      Readonly<{
        dispatched: boolean;
        errorCode: CandidateScoringErrorCode;
        failureCause?: CandidateScoringFailureCause;
        invalidOutput?: unknown;
        outcome: "failed";
      }>);

/** The one definite, unbilled provider failure retried inside the attempt. */
export type CandidateScoringProviderRetry = Readonly<{
  retriedFailureSubCode: SourcingScoringRetryableFailureSubCode;
}>;

export interface CandidateScorer {
  readonly configured: boolean;
  readonly provider: "openai";
  readonly score: (
    request: CandidateScoringRequest,
  ) => Promise<CandidateScoringOutcome>;
}

const unknownInvocationMetadata = Object.freeze({
  inputTokenCount: null,
  outputTokenCount: null,
  providerResponseId: null,
  usageMeasurementStatus: "unknown" as const,
});

export const unavailableCandidateScorer: CandidateScorer = Object.freeze({
  configured: false,
  provider: "openai",
  score: async () =>
    Object.freeze({
      ...unknownInvocationMetadata,
      dispatched: false as const,
      errorCode: "provider_not_configured" as const,
      outcome: "failed" as const,
    }),
});

type AcceptedScoringEvaluation = Extract<
  SourcingScoringResult,
  { ok: true }
>["value"];

export type SourcingEvaluationManifest = Readonly<{
  criteriaSchemaVersion: 1;
  evaluationInput: DomainSourcingEvaluationInput;
  profileContentChecksum: string;
  profileSnapshotId: string;
  schemaVersion: 1;
  strategyVersionId: string;
}>;

/** One criterion's Run-pinned evidence profile, scoped to the snapshot. */
export type PinnedSourcingCriterionEvidence = Readonly<{
  criterionId: string;
  evidenceKinds: readonly StrategyCriterionEvidenceKind[];
  resolvableOnSearch: boolean;
  resolvableOnThisScope: boolean;
}>;

export type ExactSourcingCriterionEvidence = Readonly<{
  classifierVersion: string;
  criteria: readonly PinnedSourcingCriterionEvidence[];
  evidenceScope: "import" | "profile_enrich" | "search";
}>;

export type ExactSourcingEvaluationWorkInput = Readonly<{
  /** The Run's frozen as-of date; derived tenure never reads a clock. */
  asOfDateUtc: string;
  correlationId: string;
  criteria: StrategyCriteriaV1;
  criteriaSchemaVersion: 1;
  /** Present exactly for scoring policy v2. */
  criterionEvidence: ExactSourcingCriterionEvidence | null;
  expectedGeneration: number;
  policy: Readonly<{
    costPolicyId: string;
    inputMaximumUtf8Bytes: number;
    inputSchemaVersion: number;
    inputTokenReservation: number;
    outputTokenMaximum: number;
    profileSchemaVersion: number;
    requestTimeoutMilliseconds: number;
    scoringPolicyVersion: number;
    thresholdsVersion: number;
  }>;
  profileContentChecksum: string;
  profileSnapshot: SourcingProfessionalSnapshotForEvaluation;
  profileSnapshotId: string;
  prompt: CandidateScoringPrompt;
  /**
   * A ranked route's relevance tier for this result, or null for a result no
   * ranked route retrieved. Retrieval context only, never evidence.
   */
  retrieval: SourcingEvaluationRetrievalContext | null;
  strategyVersionId: string;
  workItemId: string;
}>;

export type LoadSourcingEvaluationInputResult =
  | Readonly<{ input: ExactSourcingEvaluationWorkInput; outcome: "ready" }>
  | Readonly<{
      outcome:
        | "inactive"
        | "not_found"
        | "invalid_input"
        | "prompt_unavailable"
        | "stale"
        | "suppressed"
        | "unavailable";
    }>;

export type SourcingEvaluationFence = Readonly<{
  aiRunId: string;
  attemptId: string;
  claimToken: string;
  expectedGeneration: number;
  providerEffectKey: string;
  workItemId: string;
}>;

export type ClaimSourcingEvaluationResult =
  | Readonly<{
      attemptNumber: number;
      fence: SourcingEvaluationFence;
      leaseExpiresAt: string;
      outcome: "claimed";
    }>
  | Readonly<{
      outcome:
        | "already_accepted"
        | "attempts_exhausted"
        | "billing_stopped"
        | "inactive"
        | "insufficient_credit"
        | "not_found"
        | "invalid_input"
        | "prompt_unavailable"
        | "reconciliation_required"
        | "replacement_authorization_required"
        | "stale"
        | "suppressed"
        | "unavailable";
    }>;

export type MarkSourcingEvaluationCallingResult = Readonly<{
  outcome:
    "already_calling" | "calling" | "claim_lost" | "stale" | "unavailable";
}>;

export type CandidateScoringSettlement =
  | Readonly<{
      evaluation: AcceptedScoringEvaluation;
      invocation: CandidateScoringInvocationMetadata;
      modelOutput: SourcingEvaluationModelOutput;
      outcome: "accepted";
      providerRetry: CandidateScoringProviderRetry | null;
    }>
  | Readonly<{
      dispatched: boolean;
      errorCode:
        CandidateScoringErrorCode | "sourcing_scoring_evidence_invalid";
      failureSubCode: SourcingScoringFailureSubCode | null;
      invocation: CandidateScoringInvocationMetadata;
      modelOutput?: unknown;
      outcome: "failed";
      providerRetry: CandidateScoringProviderRetry | null;
    }>;

export type SettleSourcingEvaluationResult = Readonly<{
  evaluationId?: string;
  outcome:
    | "accepted"
    | "already_settled"
    | "failed"
    | "claim_lost"
    | "stale"
    | "suppressed"
    | "unavailable";
}>;

export type LoadSourcingEvaluationAttemptStateResult = Readonly<{
  evaluationId?: string;
  outcome: "accepted" | "failed" | "claim_lost" | "unsettled" | "unavailable";
}>;

export type FailSourcingEvaluationInputTooLargeResult = Readonly<{
  outcome:
    | "failed"
    | "inactive"
    | "not_found"
    | "stale"
    | "suppressed"
    | "unavailable";
}>;

export interface SourcingEvaluationStore {
  /**
   * Ends exact pending work whose bounded input still exceeds the request
   * limit. It is fenced like a claim and never creates an attempt or AI run.
   */
  readonly failSourcingEvaluationInputTooLarge: (
    input: Readonly<{
      correlationId: string;
      expectedDeliveryOrdinal: number;
      expectedGeneration: number;
      workItemId: string;
    }>,
  ) => Promise<FailSourcingEvaluationInputTooLargeResult>;
  readonly claimSourcingEvaluation: (
    input: Readonly<{
      claimToken: string;
      correlationId: string;
      estimatedInputTokens: number;
      expectedDeliveryOrdinal: number;
      expectedGeneration: number;
      inputManifest: SourcingEvaluationManifest;
      inputManifestChecksum: string;
      /** The reviewed claim lease for the loaded cost policy's limits. */
      leaseSeconds: number;
      workItemId: string;
    }>,
  ) => Promise<ClaimSourcingEvaluationResult>;
  readonly loadSourcingEvaluationAttemptState: (
    input: Readonly<{
      attemptId: string;
      claimToken: string;
    }>,
  ) => Promise<LoadSourcingEvaluationAttemptStateResult>;
  readonly loadSourcingEvaluationInput: (
    input: Readonly<{
      correlationId: string;
      expectedDeliveryOrdinal: number;
      expectedGeneration: number;
      workItemId: string;
    }>,
  ) => Promise<LoadSourcingEvaluationInputResult>;
  readonly markSourcingEvaluationCalling: (
    input: Readonly<{
      fence: SourcingEvaluationFence;
      providerEffectKey: string;
    }>,
  ) => Promise<MarkSourcingEvaluationCallingResult>;
  readonly settleSourcingEvaluation: (
    input: Readonly<{
      fence: SourcingEvaluationFence;
      settlement: CandidateScoringSettlement;
    }>,
  ) => Promise<SettleSourcingEvaluationResult>;
}

export type SourcingEvaluationReadCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  roleId: string;
  sourcingRunResultId: string;
}>;

export type StoredSourcingEvaluationEvidence = Readonly<{
  fieldId: string;
  valueJson: string | null;
}>;

export type StoredSourcingCriterionEvaluation = Readonly<{
  criterionId: string;
  effect: "penalty" | "positive";
  evidence: readonly StoredSourcingEvaluationEvidence[];
  explanation: string;
  fulfillment: string;
  magnitude: 1 | 2 | 3;
  outcome: "matched" | "missed" | "not_applicable" | "unknown";
  scoreContribution: string;
  severity: string;
}>;

export type StoredSourcingCandidateEvaluation = Readonly<{
  allPositiveEvidenceUnknown: boolean;
  candidateEvaluationId: string;
  createdAt: string;
  criteria: readonly StoredSourcingCriterionEvaluation[];
  evidenceCoverage: string;
  hasLimitedEvidence: boolean;
  manualReviewRequired: boolean;
  profileSnapshotId: string;
  rankingReason: string;
  rankingReasonCriterionIds: readonly string[];
  rankingReasonEvidence: readonly StoredSourcingEvaluationEvidence[];
  score: string;
  scoringCostPolicyId: string;
  scoringPolicyVersion: 1 | 2;
  sourcingRunResultId: string;
  strategyVersionId: string;
  thresholdsVersion: 1;
  tier: 1 | 2 | 3;
}>;

export type SourcingEvaluationReadPortResult =
  | Readonly<{
      evaluation: StoredSourcingCandidateEvaluation;
      outcome: "available";
    }>
  | Readonly<{
      failureCode: string | null;
      outcome: "failed" | "pending";
      workGeneration: number;
      workItemId: string;
      workStatus:
        | "awaiting_prompt"
        | "cancelled"
        | "failed"
        | "pending"
        | "processing"
        | "succeeded";
    }>
  | Readonly<{ outcome: "forbidden" | "not_found" | "suppressed" }>;

export interface SourcingEvaluationReadStore {
  readonly loadSourcingCandidateEvaluation: (
    command: SourcingEvaluationReadCommand,
  ) => Promise<SourcingEvaluationReadPortResult>;
}

export type LoadSourcingCandidateEvaluationResult =
  | SourcingEvaluationReadPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

/** Read one protected persisted evaluation without exposing provider payloads. */
export async function loadSourcingCandidateEvaluation(
  store: SourcingEvaluationReadStore,
  command: SourcingEvaluationReadCommand,
): Promise<LoadSourcingCandidateEvaluationResult> {
  if (
    !uuidPattern.test(command.actorAuthUserId) ||
    !uuidPattern.test(command.actorMemberId) ||
    !uuidPattern.test(command.roleId) ||
    !uuidPattern.test(command.sourcingRunResultId)
  )
    return { outcome: "invalid_request" };
  try {
    return await store.loadSourcingCandidateEvaluation(command);
  } catch {
    return { outcome: "unavailable" };
  }
}

export type ExecuteSourcingEvaluationCommand = Readonly<{
  correlationId: string;
  expectedDeliveryOrdinal: number;
  expectedGeneration: number;
  workItemId: string;
}>;

/** IDs and closed state only. Never return profile, prompt, claim or model output. */
export type ExecuteSourcingEvaluationResult = Readonly<{
  evaluationId?: string;
  outcome:
    | "accepted"
    | "already_accepted"
    | "attempts_exhausted"
    | "billing_stopped"
    | "failed"
    | "inactive"
    | "insufficient_credit"
    | "invalid_input"
    | "not_found"
    | "prompt_unavailable"
    | "reconciliation_required"
    | "replacement_authorization_required"
    | "stale"
    | "suppressed"
    | "unavailable";
}>;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const checksumPattern = /^[0-9a-f]{64}$/u;

function validCommand(command: ExecuteSourcingEvaluationCommand): boolean {
  return (
    Object.keys(command).sort().join(",") ===
      "correlationId,expectedDeliveryOrdinal,expectedGeneration,workItemId" &&
    uuidPattern.test(command.workItemId) &&
    uuidPattern.test(command.correlationId) &&
    Number.isSafeInteger(command.expectedDeliveryOrdinal) &&
    command.expectedDeliveryOrdinal >= 0 &&
    Number.isSafeInteger(command.expectedGeneration) &&
    command.expectedGeneration > 0
  );
}

function exactLoadedInput(
  input: ExactSourcingEvaluationWorkInput,
  command: ExecuteSourcingEvaluationCommand,
): boolean {
  return (
    input.workItemId === command.workItemId &&
    input.expectedGeneration === command.expectedGeneration &&
    input.correlationId === command.correlationId &&
    uuidPattern.test(input.profileSnapshotId) &&
    uuidPattern.test(input.strategyVersionId) &&
    uuidPattern.test(input.prompt.id) &&
    checksumPattern.test(input.profileContentChecksum) &&
    checksumPattern.test(input.prompt.schemaHash) &&
    input.prompt.model === sourcingCandidateScoringModel &&
    input.prompt.schemaVersion === 1 &&
    input.prompt.template.length > 0 &&
    input.prompt.template === input.prompt.template.trim().normalize("NFC") &&
    input.criteriaSchemaVersion === 1 &&
    input.policy.inputMaximumUtf8Bytes ===
      sourcingEvaluationInputMaximumUtf8Bytes &&
    input.policy.inputTokenReservation ===
      sourcingEvaluationInputTokenReservation &&
    sourcingScoringRequestLimits(
      input.policy.outputTokenMaximum,
      input.policy.requestTimeoutMilliseconds,
    ) !== null &&
    ((input.policy.scoringPolicyVersion === 1 &&
      input.policy.inputSchemaVersion === 1 &&
      input.policy.profileSchemaVersion === 1 &&
      input.criterionEvidence === null &&
      input.retrieval === null) ||
      (input.policy.scoringPolicyVersion === 2 &&
        input.policy.inputSchemaVersion === 2 &&
        (input.policy.profileSchemaVersion === 1 ||
          input.policy.profileSchemaVersion === 2) &&
        input.criterionEvidence !== null)) &&
    /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/u.test(
      input.asOfDateUtc,
    ) &&
    input.policy.thresholdsVersion === 1 &&
    /^[a-z0-9._:-]{1,200}$/u.test(input.policy.costPolicyId)
  );
}

/**
 * The database pins criterion evidence per Run with its SQL mirror of the
 * domain classifier. Recomputing here with the exact pinned classifier version
 * makes any drift between the two implementations fail closed before a paid
 * call instead of mis-scoring; an unknown version is refused.
 */
function pinnedCriterionScopes(
  input: ExactSourcingEvaluationWorkInput,
): readonly SourcingCriterionEvidenceScope[] | null {
  const pinned = input.criterionEvidence;
  if (
    pinned === null ||
    !isStrategyCriterionEvidenceClassifierVersion(pinned.classifierVersion)
  )
    return null;
  const classifierVersion = pinned.classifierVersion;
  const scoreable = input.criteria.items.filter(
    (criterion) => criterion.effect !== "hard_exclude",
  );
  const byId = new Map(
    pinned.criteria.map((criterion) => [criterion.criterionId, criterion]),
  );
  if (byId.size !== pinned.criteria.length || byId.size !== scoreable.length)
    return null;
  const scopes: SourcingCriterionEvidenceScope[] = [];
  for (const criterion of scoreable) {
    const profile = byId.get(criterion.id);
    const expected = classifyStrategyCriterionEvidence(
      criterion,
      classifierVersion,
    );
    if (
      profile === undefined ||
      profile.resolvableOnSearch !== expected.resolvableOnSearch ||
      profile.evidenceKinds.length !== expected.evidenceKinds.length ||
      profile.evidenceKinds.some(
        (kind, index) => kind !== expected.evidenceKinds[index],
      ) ||
      profile.resolvableOnThisScope !==
        (pinned.evidenceScope === "search" ? expected.resolvableOnSearch : true)
    )
      return null;
    scopes.push(
      Object.freeze({
        criterionId: criterion.id,
        evidenceKinds: profile.evidenceKinds,
        resolvableOnThisScope: profile.resolvableOnThisScope,
      }),
    );
  }
  return Object.freeze(scopes);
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

function utf8ByteCount(value: string): number {
  return new TextEncoder().encode(value).length;
}

function manifestOverheadUtf8Bytes(
  input: ExactSourcingEvaluationWorkInput,
): number {
  const withPlaceholder = canonicalStrategyJson({
    criteriaSchemaVersion: input.criteriaSchemaVersion,
    evaluationInput: null,
    profileContentChecksum: input.profileContentChecksum,
    profileSnapshotId: input.profileSnapshotId,
    schemaVersion: 1,
    strategyVersionId: input.strategyVersionId,
  });
  return utf8ByteCount(withPlaceholder) - utf8ByteCount("null");
}

function validFence(
  claim: Extract<ClaimSourcingEvaluationResult, { outcome: "claimed" }>,
  command: ExecuteSourcingEvaluationCommand,
  claimToken: string,
): boolean {
  return (
    claim.fence.workItemId === command.workItemId &&
    claim.fence.expectedGeneration === command.expectedGeneration &&
    claim.fence.claimToken === claimToken &&
    /^[A-Za-z0-9|:_-]{1,255}$/u.test(claim.fence.providerEffectKey) &&
    uuidPattern.test(claim.fence.aiRunId) &&
    uuidPattern.test(claim.fence.attemptId) &&
    Number.isSafeInteger(claim.attemptNumber) &&
    claim.attemptNumber > 0 &&
    Number.isFinite(Date.parse(claim.leaseExpiresAt))
  );
}

async function settleWithReconciliation(
  store: SourcingEvaluationStore,
  fence: SourcingEvaluationFence,
  settlement: CandidateScoringSettlement,
): Promise<ExecuteSourcingEvaluationResult> {
  try {
    const settled = await store.settleSourcingEvaluation({ fence, settlement });
    if (settled.outcome === "accepted") {
      return settled.evaluationId !== undefined &&
        uuidPattern.test(settled.evaluationId)
        ? { evaluationId: settled.evaluationId, outcome: "accepted" }
        : { outcome: "unavailable" };
    }
    if (settled.outcome === "already_settled") {
      return settled.evaluationId !== undefined &&
        uuidPattern.test(settled.evaluationId)
        ? { evaluationId: settled.evaluationId, outcome: "accepted" }
        : { outcome: "failed" };
    }
    if (settled.outcome === "failed") return { outcome: "failed" };
    if (settled.outcome === "suppressed") return { outcome: "suppressed" };
    if (settled.outcome === "stale") return { outcome: "stale" };
    if (settled.outcome !== "claim_lost" && settled.outcome !== "unavailable")
      return { outcome: "unavailable" };
  } catch {
    // The commit may have succeeded. Read the exact attempt once; never call AI again.
  }
  try {
    const state = await store.loadSourcingEvaluationAttemptState({
      attemptId: fence.attemptId,
      claimToken: fence.claimToken,
    });
    if (
      state.outcome === "accepted" &&
      state.evaluationId !== undefined &&
      uuidPattern.test(state.evaluationId)
    )
      return { evaluationId: state.evaluationId, outcome: "accepted" };
    if (state.outcome === "failed") return { outcome: "failed" };
  } catch {
    // Closed below; settlement is the only operation recovery may revisit.
  }
  return { outcome: "reconciliation_required" };
}

function invocationMetadata(
  outcome: CandidateScoringOutcome,
): CandidateScoringInvocationMetadata {
  return Object.freeze({
    inputTokenCount: outcome.inputTokenCount,
    outputTokenCount: outcome.outputTokenCount,
    providerResponseId: outcome.providerResponseId,
    usageMeasurementStatus: outcome.usageMeasurementStatus,
  });
}

function failedSettlement(
  outcome: Extract<CandidateScoringOutcome, { outcome: "failed" }>,
  providerRetry: CandidateScoringProviderRetry | null,
): CandidateScoringSettlement {
  return Object.freeze({
    dispatched: outcome.dispatched,
    errorCode: outcome.errorCode,
    failureSubCode: isSourcingScoringFailureSubCode(outcome.failureCause)
      ? outcome.failureCause
      : null,
    invocation: invocationMetadata(outcome),
    ...(outcome.invalidOutput === undefined
      ? {}
      : { modelOutput: outcome.invalidOutput }),
    outcome: "failed" as const,
    providerRetry,
  });
}

/**
 * Whether one more request deadline fits the claim lease. The same bound
 * admits the first dispatch, so a retry never outlives the fence.
 */
function leaseHoldsAnotherRequest(
  leaseExpiresAt: string,
  now: () => Date,
  requestTimeoutMilliseconds: number,
): boolean {
  const current = now().valueOf();
  return (
    Number.isFinite(current) &&
    current + requestTimeoutMilliseconds < Date.parse(leaseExpiresAt)
  );
}

/**
 * Execute the one sensitive A5 scoring call. Calling state is durable before
 * dispatch, and ambiguous settlement is resolved by an exact read only.
 */
export async function executeSourcingEvaluation(
  ports: Readonly<{
    scorer: CandidateScorer;
    store: SourcingEvaluationStore;
  }>,
  command: ExecuteSourcingEvaluationCommand,
  dependencies: Readonly<{
    claimToken: () => string;
    now: () => Date;
  }>,
): Promise<ExecuteSourcingEvaluationResult> {
  if (!validCommand(command)) return { outcome: "unavailable" };
  let loaded: LoadSourcingEvaluationInputResult;
  try {
    loaded = await ports.store.loadSourcingEvaluationInput(command);
  } catch {
    return { outcome: "unavailable" };
  }
  if (loaded.outcome !== "ready") return loaded;
  if (!exactLoadedInput(loaded.input, command))
    return { outcome: "unavailable" };

  const overhead = Object.freeze({
    manifestUtf8ByteCount: manifestOverheadUtf8Bytes(loaded.input),
    promptUtf8ByteCount: utf8ByteCount(loaded.input.prompt.template),
  });
  let built: BuildSourcingEvaluationInputResult<DomainSourcingEvaluationInput>;
  if (loaded.input.policy.scoringPolicyVersion === 2) {
    const scopes = pinnedCriterionScopes(loaded.input);
    if (scopes === null) return { outcome: "invalid_input" };
    built = buildSourcingEvaluationInputV2(
      loaded.input.profileSnapshot,
      loaded.input.criteria,
      scopes,
      overhead,
      {
        asOfDateUtc: loaded.input.asOfDateUtc,
        ...(loaded.input.retrieval === null
          ? {}
          : { retrieval: loaded.input.retrieval }),
      },
    );
  } else {
    built = buildSourcingEvaluationInput(
      loaded.input.profileSnapshot,
      loaded.input.criteria,
      overhead,
    );
  }
  // A bounded input that still cannot fit is deterministic: retrying the same
  // snapshot, rubric and prompt cannot fit it, so the exact work ends with its
  // own closed code instead of staying pending or reading as configuration.
  const failInputTooLarge =
    async (): Promise<ExecuteSourcingEvaluationResult> => {
      try {
        const failed = await ports.store.failSourcingEvaluationInputTooLarge({
          correlationId: command.correlationId,
          expectedDeliveryOrdinal: command.expectedDeliveryOrdinal,
          expectedGeneration: command.expectedGeneration,
          workItemId: command.workItemId,
        });
        return { outcome: failed.outcome };
      } catch {
        return { outcome: "unavailable" };
      }
    };
  if (!built.ok)
    return built.error.code === "sourcing_scoring_input_too_large"
      ? failInputTooLarge()
      : { outcome: "invalid_input" };
  const completeInputBytes = built.value.completeEnvelopeUtf8ByteCount;
  if (
    completeInputBytes > sourcingEvaluationInputMaximumUtf8Bytes ||
    completeInputBytes > sourcingEvaluationInputTokenReservation
  )
    return failInputTooLarge();

  const manifest: SourcingEvaluationManifest = Object.freeze({
    criteriaSchemaVersion: loaded.input.criteriaSchemaVersion,
    evaluationInput: built.value.input,
    profileContentChecksum: loaded.input.profileContentChecksum,
    profileSnapshotId: loaded.input.profileSnapshotId,
    schemaVersion: 1,
    strategyVersionId: loaded.input.strategyVersionId,
  });
  const claimToken = dependencies.claimToken();
  if (!uuidPattern.test(claimToken)) return { outcome: "unavailable" };
  // The loaded cost policy pins the reviewed cap and deadline for this stage;
  // the claim lease holds that deadline twice plus settlement.
  const limits = sourcingScoringRequestLimits(
    loaded.input.policy.outputTokenMaximum,
    loaded.input.policy.requestTimeoutMilliseconds,
  );
  if (limits === null) return { outcome: "unavailable" };

  let claim: ClaimSourcingEvaluationResult;
  try {
    claim = await ports.store.claimSourcingEvaluation({
      claimToken,
      correlationId: command.correlationId,
      estimatedInputTokens: completeInputBytes,
      expectedDeliveryOrdinal: command.expectedDeliveryOrdinal,
      expectedGeneration: command.expectedGeneration,
      inputManifest: manifest,
      inputManifestChecksum: await sha256(canonicalStrategyJson(manifest)),
      leaseSeconds: limits.claimLeaseSeconds,
      workItemId: command.workItemId,
    });
  } catch {
    return { outcome: "unavailable" };
  }
  if (claim.outcome !== "claimed") return claim;
  if (!validFence(claim, command, claimToken))
    return { outcome: "unavailable" };

  const now = dependencies.now().valueOf();
  const deadline = now + limits.requestTimeoutMilliseconds;
  if (
    !Number.isFinite(now) ||
    deadline >= Date.parse(claim.leaseExpiresAt) ||
    !ports.scorer.configured
  ) {
    const failure: Extract<CandidateScoringOutcome, { outcome: "failed" }> = {
      ...unknownInvocationMetadata,
      dispatched: false,
      errorCode: ports.scorer.configured
        ? "provider_timeout"
        : "provider_not_configured",
      outcome: "failed",
    };
    return settleWithReconciliation(
      ports.store,
      claim.fence,
      failedSettlement(failure, null),
    );
  }

  let marked: MarkSourcingEvaluationCallingResult;
  try {
    marked = await ports.store.markSourcingEvaluationCalling({
      fence: claim.fence,
      providerEffectKey: claim.fence.providerEffectKey,
    });
  } catch {
    return { outcome: "reconciliation_required" };
  }
  if (marked.outcome !== "calling") {
    return marked.outcome === "already_calling" ||
      marked.outcome === "claim_lost"
      ? { outcome: "reconciliation_required" }
      : { outcome: marked.outcome };
  }

  const request: CandidateScoringRequest = Object.freeze({
    completeEnvelopeUtf8ByteCount: completeInputBytes,
    inputCanonicalJson: built.value.canonicalJson,
    limits,
    prompt: loaded.input.prompt,
  });
  const invokeScorer = async (): Promise<CandidateScoringOutcome> => {
    try {
      return await ports.scorer.score(request);
    } catch {
      // A throw after the calling boundary proves nothing about dispatch.
      return {
        ...unknownInvocationMetadata,
        dispatched: true,
        errorCode: "provider_unavailable",
        failureCause: "scorer_threw",
        outcome: "failed",
      };
    }
  };
  let providerOutcome = await invokeScorer();
  // Exactly one retry, inside the same attempt, provider effect and lease, for
  // a provider failure that carries no usage and no response id: a failure
  // status, a connection never established, or a connection lost before any
  // response. A response, measured usage, an elapsed deadline or a thrown
  // scorer shows the request may have reached the provider and is never re-sent.
  let providerRetry: CandidateScoringProviderRetry | null = null;
  if (
    providerOutcome.outcome === "failed" &&
    providerOutcome.errorCode === "provider_unavailable" &&
    providerOutcome.usageMeasurementStatus === "unknown" &&
    providerOutcome.providerResponseId === null &&
    isSourcingScoringRetryableFailureSubCode(providerOutcome.failureCause) &&
    leaseHoldsAnotherRequest(
      claim.leaseExpiresAt,
      dependencies.now,
      limits.requestTimeoutMilliseconds,
    )
  ) {
    providerRetry = Object.freeze({
      retriedFailureSubCode: providerOutcome.failureCause,
    });
    providerOutcome = await invokeScorer();
  }
  if (providerOutcome.outcome === "failed") {
    return settleWithReconciliation(
      ports.store,
      claim.fence,
      failedSettlement(providerOutcome, providerRetry),
    );
  }

  const evaluated = evaluateSourcingAssessment(
    built.value.input,
    providerOutcome.output,
  );
  if (!evaluated.ok) {
    return settleWithReconciliation(ports.store, claim.fence, {
      dispatched: true,
      errorCode: "sourcing_scoring_evidence_invalid",
      failureSubCode: isSourcingScoringFailureSubCode(evaluated.error.code)
        ? evaluated.error.code
        : null,
      invocation: invocationMetadata(providerOutcome),
      modelOutput: providerOutcome.output,
      outcome: "failed",
      providerRetry,
    });
  }
  return settleWithReconciliation(ports.store, claim.fence, {
    evaluation: evaluated.value,
    invocation: invocationMetadata(providerOutcome),
    modelOutput: providerOutcome.output,
    outcome: "accepted",
    providerRetry,
  });
}
