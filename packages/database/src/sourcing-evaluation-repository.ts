import {
  sourcingCandidateScoringModel,
  type CandidateScoringSettlement,
  type ClaimSourcingEvaluationResult,
  type ExactSourcingCriterionEvidence,
  type ExactSourcingEvaluationWorkInput,
  type LoadSourcingEvaluationAttemptStateResult,
  type LoadSourcingEvaluationInputResult,
  type MarkSourcingEvaluationCallingResult,
  type SettleSourcingEvaluationResult,
  type SourcingEvaluationReadPortResult,
  type SourcingEvaluationReadStore,
  type SourcingEvaluationStore,
  type StoredSourcingCandidateEvaluation,
  type StoredSourcingEvaluationEvidence,
} from "@provena/application";
import { sourcingScoringRequestLimits } from "@provena/domain";

export type SourcingEvaluationQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

export type SourcingEvaluationRepository = SourcingEvaluationStore &
  SourcingEvaluationReadStore;

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const checksumPattern = /^[0-9a-f]{64}$/u;
const criterionIdPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const sourceFieldIdPattern =
  /^(?:basic_profile|employment\.(?:current|past)\.\d{1,3}|education\.\d{1,2})\.[a-z][a-z0-9_]*$/u;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && uuidPattern.test(value)
    ? value.toLowerCase()
    : null;
}

function integer(value: unknown, minimum = 0): number | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum
    ? value
    : null;
}

function text(value: unknown, maximum = 2_000): string | null {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximum &&
    value === value.trim().normalize("NFC")
    ? value
    : null;
}

function timestamp(value: unknown): string | null {
  return typeof value === "string" &&
    value.length <= 64 &&
    Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function fixedDecimal(
  value: unknown,
  minimum: number,
  maximum: number,
): string | null {
  const numberValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && /^-?\d+(?:\.\d{1,8})?$/u.test(value)
        ? Number(value)
        : Number.NaN;
  if (
    !Number.isFinite(numberValue) ||
    numberValue < minimum ||
    numberValue > maximum ||
    Math.abs(numberValue * 10_000 - Math.round(numberValue * 10_000)) > 1e-7
  )
    return null;
  return Object.is(numberValue, -0) ? "0.0000" : numberValue.toFixed(4);
}

function fixedContributionDecimal(
  value: unknown,
  minimum: number,
  maximum: number,
): string | null {
  if (typeof value === "string" && !/^-?\d+(?:\.\d{1,8})?$/u.test(value))
    return null;
  const numberValue =
    typeof value === "number" || typeof value === "string"
      ? Number(value)
      : Number.NaN;
  const fixed = numberValue.toFixed(8);
  if (
    !Number.isFinite(numberValue) ||
    numberValue < minimum ||
    numberValue > maximum ||
    Math.abs(numberValue - Number(fixed)) > 1e-10
  )
    return null;
  return Object.is(numberValue, -0) ? "0.00000000" : fixed;
}

function evidenceReferences(
  value: unknown,
): readonly StoredSourcingEvaluationEvidence[] | null {
  if (!Array.isArray(value) || value.length > 20) return null;
  const result: StoredSourcingEvaluationEvidence[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    const evidence = record(item);
    const fieldId = evidence === null ? null : text(evidence.fieldId, 160);
    const valueJson = evidence?.valueJson;
    if (
      fieldId === null ||
      !sourceFieldIdPattern.test(fieldId) ||
      seen.has(fieldId) ||
      (valueJson !== null &&
        (typeof valueJson !== "string" || valueJson.length > 20_000))
    )
      return null;
    seen.add(fieldId);
    result.push(Object.freeze({ fieldId, valueJson }));
  }
  return Object.freeze(result);
}

function databaseResult(rows: unknown): Record<string, unknown> {
  if (!Array.isArray(rows) || rows.length !== 1)
    throw new Error("Invalid Candidate-scoring database result.");
  const row = record(rows[0]);
  const value = row === null ? null : record(row.result);
  if (value === null || value.schemaVersion !== 1)
    throw new Error("Invalid Candidate-scoring database result.");
  return value;
}

function closedOutcome<T extends string>(
  value: Record<string, unknown>,
  allowed: readonly T[],
): T {
  if (
    typeof value.outcome !== "string" ||
    !allowed.includes(value.outcome as T)
  )
    throw new Error("Invalid Candidate-scoring database outcome.");
  return value.outcome as T;
}

const evidenceKinds = [
  "company_size",
  "company_status",
  "education",
  "industry",
  "location",
  "prose",
  "seniority",
  "tenure",
  "title",
  // Classifier v2 appends relocation after title, preserving v1 order.
  "relocation",
] as const;

function criterionEvidence(
  value: unknown,
): ExactSourcingCriterionEvidence | null {
  const evidence = record(value);
  if (
    evidence === null ||
    typeof evidence.classifierVersion !== "string" ||
    (evidence.evidenceScope !== "search" &&
      evidence.evidenceScope !== "profile_enrich" &&
      evidence.evidenceScope !== "import") ||
    !Array.isArray(evidence.criteria) ||
    evidence.criteria.length < 1 ||
    evidence.criteria.length > 20
  )
    return null;
  const criteria = evidence.criteria.map((item) => {
    const criterion = record(item);
    const criterionId =
      criterion === null ? null : text(criterion.criterionId, 64);
    const kinds = criterion?.evidenceKinds;
    if (
      criterionId === null ||
      !criterionIdPattern.test(criterionId) ||
      !Array.isArray(kinds) ||
      kinds.length < 1 ||
      kinds.some(
        (kind, index) =>
          !evidenceKinds.includes(kind as (typeof evidenceKinds)[number]) ||
          (index > 0 &&
            evidenceKinds.indexOf(kind as (typeof evidenceKinds)[number]) <=
              evidenceKinds.indexOf(
                kinds[index - 1] as (typeof evidenceKinds)[number],
              )),
      ) ||
      typeof criterion?.resolvableOnSearch !== "boolean" ||
      typeof criterion.resolvableOnThisScope !== "boolean"
    )
      return null;
    return Object.freeze({
      criterionId,
      evidenceKinds: Object.freeze(kinds as (typeof evidenceKinds)[number][]),
      resolvableOnSearch: criterion.resolvableOnSearch,
      resolvableOnThisScope: criterion.resolvableOnThisScope,
    });
  });
  if (criteria.some((criterion) => criterion === null)) return null;
  return Object.freeze({
    classifierVersion: evidence.classifierVersion,
    criteria: Object.freeze(
      criteria as NonNullable<(typeof criteria)[number]>[],
    ),
    evidenceScope: evidence.evidenceScope,
  });
}

function mapLoadInput(
  value: Record<string, unknown>,
  correlationId: string,
): LoadSourcingEvaluationInputResult {
  const outcome = closedOutcome(value, [
    "ready",
    "not_found",
    "stale",
    "inactive",
    "suppressed",
    "configuration_unavailable",
    "invalid_input",
    "unavailable",
  ] as const);
  if (outcome !== "ready") {
    if (outcome === "configuration_unavailable")
      return { outcome: "prompt_unavailable" };
    return { outcome };
  }
  const workItemId = uuid(value.workItemId);
  const expectedGeneration = integer(value.workGeneration, 1);
  const profileSnapshotId = uuid(value.profileSnapshotId);
  const strategyVersionId = uuid(value.strategyVersionId);
  const profileContentChecksum = text(value.profileContentChecksum, 64);
  const criteriaSchemaVersion = integer(value.criteriaSchemaVersion, 1);
  const prompt = record(value.prompt);
  const policy = record(value.policy);
  const profileSnapshot = record(value.professionalEvidence);
  if (
    workItemId === null ||
    expectedGeneration === null ||
    profileSnapshotId === null ||
    strategyVersionId === null ||
    profileContentChecksum === null ||
    !checksumPattern.test(profileContentChecksum) ||
    criteriaSchemaVersion !== 1 ||
    prompt === null ||
    policy === null ||
    profileSnapshot === null ||
    !Array.isArray(value.criteria)
  )
    throw new Error("Invalid Candidate-scoring input result.");
  const promptId = uuid(prompt.id);
  const promptTemplate = text(prompt.template, 64_000);
  const promptSchemaHash = text(prompt.schemaHash, 64);
  const policyId = text(policy.id, 200);
  const model = text(policy.model, 200);
  const provider = text(policy.provider, 30);
  const maximumInputUtf8Bytes = integer(policy.maximumInputUtf8Bytes, 1);
  const maximumInputTokens = integer(policy.maximumInputTokens, 1);
  const maximumOutputTokens = integer(policy.maximumOutputTokens, 1);
  const scoringPolicyVersion = integer(policy.scoringPolicyVersion, 1);
  const inputSchemaVersion = integer(policy.inputSchemaVersion, 1);
  const profileSchemaVersion = integer(policy.profileSchemaVersion, 1);
  const requestLimits = sourcingScoringRequestLimits(
    maximumOutputTokens,
    policy.requestTimeoutMilliseconds,
  );
  const asOfDateUtc =
    typeof value.asOfDateUtc === "string" &&
    /^\d{4}-\d{2}-\d{2}$/u.test(value.asOfDateUtc)
      ? value.asOfDateUtc
      : null;
  const pinnedEvidence =
    value.criterionEvidence === null
      ? null
      : criterionEvidence(value.criterionEvidence);
  if (
    asOfDateUtc === null ||
    policy.thresholdsVersion !== 1 ||
    !(
      (scoringPolicyVersion === 1 &&
        inputSchemaVersion === 1 &&
        profileSchemaVersion === 1 &&
        value.criterionEvidence === null) ||
      (scoringPolicyVersion === 2 &&
        inputSchemaVersion === 2 &&
        (profileSchemaVersion === 1 || profileSchemaVersion === 2) &&
        pinnedEvidence !== null)
    )
  )
    throw new Error("Invalid Candidate-scoring policy version result.");
  if (
    promptId === null ||
    promptTemplate === null ||
    promptSchemaHash === null ||
    !checksumPattern.test(promptSchemaHash) ||
    policyId === null ||
    provider !== "openai" ||
    model !== sourcingCandidateScoringModel ||
    maximumInputUtf8Bytes === null ||
    maximumInputTokens === null ||
    maximumOutputTokens === null ||
    policy.maximumCriteria !== 20 ||
    requestLimits === null ||
    policy.storeResponses !== false ||
    policy.toolsEnabled !== false ||
    policy.sdkMaxRetries !== 0
  )
    throw new Error("Invalid Candidate-scoring policy result.");
  // The loader projects only weighted criteria at their Strategy ordinals. Hard
  // exclusions are retrieval eligibility, so their ordinals are gaps here.
  let previousOrdinal = -1;
  const criteria = value.criteria.map((item) => {
    const criterion = record(item);
    const id = criterion === null ? null : text(criterion.id, 64);
    const effect = criterion?.effect;
    const magnitude = criterion?.magnitude;
    const ordinal = integer(criterion?.ordinal);
    const label = criterion === null ? null : text(criterion.label, 120);
    const description =
      criterion === null ? null : text(criterion.description, 500);
    if (
      id === null ||
      (effect !== "positive" && effect !== "penalty") ||
      (magnitude !== 1 && magnitude !== 2 && magnitude !== 3) ||
      label === null ||
      description === null ||
      ordinal === null ||
      ordinal <= previousOrdinal ||
      ordinal > 19
    )
      throw new Error("Invalid Candidate-scoring criterion result.");
    previousOrdinal = ordinal;
    return Object.freeze({
      description,
      effect,
      hardConstraintFilterIds: Object.freeze([]),
      id,
      label,
      magnitude,
      ordinal,
      weightLabel:
        magnitude === 1
          ? ("low" as const)
          : magnitude === 2
            ? ("medium" as const)
            : effect === "penalty"
              ? ("heavy" as const)
              : ("high" as const),
    });
  });
  if (criteria.length < 1 || criteria.length > 20)
    throw new Error("Invalid Candidate-scoring criteria result.");
  // Only a result retrieved by a ranked route carries retrieval context.
  const retrievalRecord =
    value.retrieval === undefined || value.retrieval === null
      ? null
      : record(value.retrieval);
  if (
    retrievalRecord !== null &&
    (Object.keys(retrievalRecord).join(",") !== "fit" ||
      !(
        retrievalRecord.fit === null ||
        retrievalRecord.fit === "strong" ||
        retrievalRecord.fit === "possible" ||
        retrievalRecord.fit === "weak"
      ))
  )
    throw new Error("Invalid Candidate-scoring retrieval result.");
  const retrieval =
    retrievalRecord === null
      ? null
      : Object.freeze({
          fit: retrievalRecord.fit as "possible" | "strong" | "weak" | null,
        });

  const input: ExactSourcingEvaluationWorkInput = Object.freeze({
    asOfDateUtc,
    retrieval,
    correlationId,
    criteria: Object.freeze({
      items: Object.freeze(criteria),
      schemaVersion: 1,
    }),
    criteriaSchemaVersion: 1,
    criterionEvidence: pinnedEvidence,
    expectedGeneration,
    policy: Object.freeze({
      costPolicyId: policyId,
      inputMaximumUtf8Bytes: maximumInputUtf8Bytes,
      inputSchemaVersion: inputSchemaVersion as number,
      inputTokenReservation: maximumInputTokens,
      outputTokenMaximum: maximumOutputTokens,
      profileSchemaVersion: profileSchemaVersion as number,
      requestTimeoutMilliseconds: requestLimits.requestTimeoutMilliseconds,
      scoringPolicyVersion: scoringPolicyVersion as number,
      thresholdsVersion: 1,
    }),
    profileContentChecksum,
    profileSnapshot:
      profileSnapshot as ExactSourcingEvaluationWorkInput["profileSnapshot"],
    profileSnapshotId,
    prompt: Object.freeze({
      id: promptId,
      model,
      outputSchema: prompt.schema,
      schemaHash: promptSchemaHash,
      schemaVersion: 1 as const,
      template: promptTemplate,
    }),
    strategyVersionId,
    workItemId,
  });
  return Object.freeze({ input, outcome: "ready" as const });
}

function mapClaim(
  value: Record<string, unknown>,
  input: Parameters<SourcingEvaluationStore["claimSourcingEvaluation"]>[0],
): ClaimSourcingEvaluationResult {
  const outcome = closedOutcome(value, [
    "claimed",
    "already_claimed",
    "claim_lost",
    "configuration_unavailable",
    "invalid_input",
    "budget_unavailable",
    "effect_unavailable",
    "not_found",
    "stale",
    "inactive",
    "suppressed",
    "succeeded",
    "failed",
  ] as const);
  if (outcome !== "claimed") {
    if (outcome === "configuration_unavailable")
      return { outcome: "prompt_unavailable" };
    if (outcome === "budget_unavailable")
      return { outcome: "insufficient_credit" };
    if (
      outcome === "already_claimed" ||
      outcome === "claim_lost" ||
      outcome === "effect_unavailable"
    )
      return { outcome: "reconciliation_required" };
    if (outcome === "succeeded") return { outcome: "already_accepted" };
    if (outcome === "failed") return { outcome: "attempts_exhausted" };
    return { outcome };
  }
  const attemptId = uuid(value.attemptId);
  const aiRunId = uuid(value.aiRunId);
  const workGeneration = integer(value.workGeneration, 1);
  const attemptNumber = integer(value.attemptNumber, 1);
  const providerEffectKey = text(value.providerEffectKey, 255);
  const claimExpiresAt = text(value.claimExpiresAt, 64);
  if (
    attemptId === null ||
    aiRunId === null ||
    workGeneration !== input.expectedGeneration ||
    attemptNumber === null ||
    providerEffectKey === null ||
    claimExpiresAt === null ||
    !Number.isFinite(Date.parse(claimExpiresAt)) ||
    value.provider !== "openai" ||
    value.model !== sourcingCandidateScoringModel ||
    sourcingScoringRequestLimits(
      value.maximumOutputTokens,
      value.requestTimeoutMilliseconds,
    )?.claimLeaseSeconds !== input.leaseSeconds ||
    value.storeResponses !== false ||
    value.toolsEnabled !== false ||
    value.sdkMaxRetries !== 0
  )
    throw new Error("Invalid Candidate-scoring claim result.");
  return Object.freeze({
    attemptNumber,
    fence: Object.freeze({
      aiRunId,
      attemptId,
      claimToken: input.claimToken,
      expectedGeneration: input.expectedGeneration,
      providerEffectKey,
      workItemId: input.workItemId,
    }),
    leaseExpiresAt: claimExpiresAt,
    outcome: "claimed" as const,
  });
}

function mapStoredEvaluation(
  value: Record<string, unknown>,
): StoredSourcingCandidateEvaluation {
  const candidateEvaluationId = uuid(value.candidateEvaluationId);
  const sourcingRunResultId = uuid(value.sourcingRunResultId);
  const profileSnapshotId = uuid(value.profileSnapshotId);
  const strategyVersionId = uuid(value.strategyVersionId);
  const scoringCostPolicyId = text(value.scoringCostPolicyId, 128);
  const score = fixedDecimal(value.score, 0, 100);
  const evidenceCoverage = fixedDecimal(value.evidenceCoverage, 0, 1);
  const rankingReason = text(value.rankingReason, 1_000);
  const createdAt = timestamp(value.createdAt);
  const rankingReasonEvidence = evidenceReferences(value.rankingReasonEvidence);
  if (
    candidateEvaluationId === null ||
    sourcingRunResultId === null ||
    profileSnapshotId === null ||
    strategyVersionId === null ||
    scoringCostPolicyId === null ||
    !/^[a-z0-9][a-z0-9._:-]{0,127}$/u.test(scoringCostPolicyId) ||
    score === null ||
    evidenceCoverage === null ||
    rankingReason === null ||
    createdAt === null ||
    rankingReasonEvidence === null ||
    (value.scoringPolicyVersion !== 1 && value.scoringPolicyVersion !== 2) ||
    value.thresholdsVersion !== 1 ||
    (value.tier !== 1 && value.tier !== 2 && value.tier !== 3) ||
    typeof value.hasLimitedEvidence !== "boolean" ||
    typeof value.allPositiveEvidenceUnknown !== "boolean" ||
    typeof value.manualReviewRequired !== "boolean" ||
    value.manualReviewRequired !== value.allPositiveEvidenceUnknown ||
    (value.allPositiveEvidenceUnknown && !value.hasLimitedEvidence) ||
    !Array.isArray(value.rankingReasonCriterionIds) ||
    value.rankingReasonCriterionIds.length < 1 ||
    value.rankingReasonCriterionIds.length > 20 ||
    !Array.isArray(value.criteria) ||
    value.criteria.length < 1 ||
    value.criteria.length > 20
  )
    throw new Error("Invalid protected Candidate-scoring result.");
  const rankingReasonCriterionIds = value.rankingReasonCriterionIds.map(
    (criterionId) => {
      const parsed = text(criterionId, 64);
      if (parsed === null || !criterionIdPattern.test(parsed))
        throw new Error("Invalid protected Candidate-scoring reason.");
      return parsed;
    },
  );
  if (
    new Set(rankingReasonCriterionIds).size !== rankingReasonCriterionIds.length
  )
    throw new Error("Invalid protected Candidate-scoring reason.");

  const criteria = value.criteria.map((item) => {
    const criterion = record(item);
    const criterionId =
      criterion === null ? null : text(criterion.criterionId, 64);
    const explanation =
      criterion === null ? null : text(criterion.explanation, 1_000);
    const fulfillment = fixedDecimal(criterion?.fulfillment, 0, 1);
    const severity = fixedDecimal(criterion?.severity, 0, 1);
    const scoreContribution = fixedContributionDecimal(
      criterion?.scoreContribution,
      -50,
      100,
    );
    const evidence = evidenceReferences(criterion?.evidence);
    if (
      criterionId === null ||
      !criterionIdPattern.test(criterionId) ||
      explanation === null ||
      fulfillment === null ||
      severity === null ||
      scoreContribution === null ||
      evidence === null ||
      (criterion?.effect !== "positive" && criterion?.effect !== "penalty") ||
      (criterion?.magnitude !== 1 &&
        criterion?.magnitude !== 2 &&
        criterion?.magnitude !== 3) ||
      (criterion?.outcome !== "matched" &&
        criterion?.outcome !== "missed" &&
        criterion?.outcome !== "not_applicable" &&
        criterion?.outcome !== "unknown")
    )
      throw new Error("Invalid protected Candidate-scoring criterion.");
    return Object.freeze({
      criterionId,
      effect: criterion.effect,
      evidence,
      explanation,
      fulfillment,
      magnitude: criterion.magnitude,
      outcome: criterion.outcome,
      scoreContribution,
      severity,
    });
  });
  const criterionIds = criteria.map((criterion) => criterion.criterionId);
  if (
    new Set(criterionIds).size !== criterionIds.length ||
    rankingReasonCriterionIds.some(
      (criterionId) => !criterionIds.includes(criterionId),
    )
  )
    throw new Error("Invalid protected Candidate-scoring criteria.");
  const scoreTier = Number(score) >= 80 ? 1 : Number(score) >= 50 ? 2 : 3;
  // Policy v2 caps the score tier by coverage: Tier 1 needs 0.5, Tier 2 0.35.
  const coverage = Number(evidenceCoverage);
  const expectedTier =
    value.scoringPolicyVersion === 1
      ? scoreTier
      : scoreTier === 1 && coverage >= 0.5
        ? 1
        : scoreTier <= 2 && coverage >= 0.35
          ? 2
          : 3;
  if (value.tier !== expectedTier)
    throw new Error("Invalid protected Candidate-scoring tier.");

  return Object.freeze({
    allPositiveEvidenceUnknown: value.allPositiveEvidenceUnknown,
    candidateEvaluationId,
    createdAt,
    criteria: Object.freeze(criteria),
    evidenceCoverage,
    hasLimitedEvidence: value.hasLimitedEvidence,
    manualReviewRequired: value.manualReviewRequired,
    profileSnapshotId,
    rankingReason,
    rankingReasonCriterionIds: Object.freeze(rankingReasonCriterionIds),
    rankingReasonEvidence,
    score,
    scoringCostPolicyId,
    scoringPolicyVersion: value.scoringPolicyVersion,
    sourcingRunResultId,
    strategyVersionId,
    thresholdsVersion: 1,
    tier: value.tier,
  });
}

function mapProtectedRead(
  value: Record<string, unknown>,
): SourcingEvaluationReadPortResult {
  const outcome = closedOutcome(value, [
    "available",
    "failed",
    "pending",
    "forbidden",
    "not_found",
    "suppressed",
  ] as const);
  if (outcome === "available")
    return Object.freeze({ evaluation: mapStoredEvaluation(value), outcome });
  if (outcome === "failed" || outcome === "pending") {
    const workItemId = uuid(value.workItemId);
    const workGeneration = integer(value.workGeneration, 1);
    const failureCode =
      value.failureCode === null ? null : text(value.failureCode, 200);
    const workStatus = value.workStatus;
    if (
      workItemId === null ||
      workGeneration === null ||
      (failureCode === null && value.failureCode !== null) ||
      (workStatus !== "awaiting_prompt" &&
        workStatus !== "cancelled" &&
        workStatus !== "failed" &&
        workStatus !== "pending" &&
        workStatus !== "processing" &&
        workStatus !== "succeeded")
    )
      throw new Error("Invalid Candidate-scoring work state.");
    return Object.freeze({
      failureCode,
      outcome,
      workGeneration,
      workItemId,
      workStatus,
    });
  }
  return Object.freeze({ outcome });
}

function databaseOutcome(settlement: CandidateScoringSettlement): string {
  if (settlement.outcome === "accepted") return "succeeded";
  switch (settlement.errorCode) {
    case "input_too_large":
      return "input_too_large";
    case "provider_not_configured":
      return "configuration_unavailable";
    case "provider_credits_exhausted":
      return "insufficient_credit";
    case "provider_refused":
      return "refusal";
    case "provider_timeout":
      return "timeout";
    case "sourcing_scoring_output_invalid":
      return "invalid_schema";
    case "sourcing_scoring_evidence_invalid":
      return "invalid_evidence";
    default:
      return "unknown";
  }
}

function usageJson(settlement: CandidateScoringSettlement) {
  const usage = settlement.invocation;
  return usage.usageMeasurementStatus === "measured" &&
    usage.inputTokenCount !== null &&
    usage.outputTokenCount !== null
    ? {
        inputTokens: usage.inputTokenCount,
        measurementStatus: "measured",
        outputTokens: usage.outputTokenCount,
      }
    : { measurementStatus: "unknown" };
}

export function createSourcingEvaluationRepository(
  execute: SourcingEvaluationQueryExecutor,
): SourcingEvaluationRepository {
  const repository: SourcingEvaluationRepository = {
    async loadSourcingCandidateEvaluation(input) {
      const value = databaseResult(
        await execute`select private.load_sourcing_candidate_evaluation(
          ${input.actorMemberId}::uuid, ${input.actorAuthUserId}::uuid,
          ${input.roleId}::uuid, ${input.sourcingRunResultId}::uuid
        ) as result`,
      );
      return mapProtectedRead(value);
    },

    async loadSourcingEvaluationInput(input) {
      const value = databaseResult(
        await execute`select private.load_sourcing_candidate_evaluation_input(
          ${input.workItemId}::uuid, ${input.expectedGeneration}::bigint,
          ${input.expectedDeliveryOrdinal}::bigint,
          ${input.correlationId}::uuid
        ) as result`,
      );
      return mapLoadInput(value, input.correlationId);
    },

    async failSourcingEvaluationInputTooLarge(input) {
      const value = databaseResult(
        await execute`select private.fail_sourcing_candidate_evaluation_input_too_large(
          ${input.workItemId}::uuid, ${input.expectedGeneration}::bigint,
          ${input.expectedDeliveryOrdinal}::bigint,
          ${input.correlationId}::uuid
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "failed",
        "inactive",
        "not_found",
        "stale",
        "suppressed",
      ] as const);
      return Object.freeze({ outcome });
    },

    async claimSourcingEvaluation(input) {
      const value = databaseResult(
        await execute`select private.claim_sourcing_candidate_evaluation(
          ${input.workItemId}::uuid, ${input.expectedGeneration}::bigint,
          ${input.expectedDeliveryOrdinal}::bigint,
          ${input.correlationId}::uuid, ${input.claimToken}::uuid,
          ${input.leaseSeconds}::integer,
          ${JSON.stringify(input.inputManifest)}::jsonb,
          ${input.inputManifestChecksum}::text,
          ${input.estimatedInputTokens}::integer
        ) as result`,
      );
      return mapClaim(value, input);
    },

    async markSourcingEvaluationCalling(input) {
      const value = databaseResult(
        await execute`select private.mark_sourcing_candidate_evaluation_calling(
          ${input.fence.attemptId}::uuid, ${input.fence.claimToken}::uuid,
          ${input.providerEffectKey}::text
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "calling",
        "already_calling",
        "claim_lost",
        "not_found",
        "terminal",
      ] as const);
      if (outcome === "not_found") return { outcome: "stale" };
      if (outcome === "terminal") return { outcome: "claim_lost" };
      return { outcome } as MarkSourcingEvaluationCallingResult;
    },

    async settleSourcingEvaluation(input) {
      const settlement = input.settlement;
      const providerResponseId = settlement.invocation.providerResponseId;
      const evaluation =
        settlement.outcome === "accepted"
          ? settlement.modelOutput
          : (settlement.modelOutput ?? null);
      const errorCode =
        settlement.outcome === "failed" ? settlement.errorCode : null;
      const failureSubCode =
        settlement.outcome === "failed" ? settlement.failureSubCode : null;
      const retried = settlement.providerRetry?.retriedFailureSubCode ?? null;
      const value = databaseResult(
        await execute`select private.settle_sourcing_candidate_evaluation(
          ${input.fence.attemptId}::uuid, ${input.fence.claimToken}::uuid,
          ${databaseOutcome(settlement)}::text,
          ${JSON.stringify(usageJson(settlement))}::jsonb,
          ${providerResponseId}::text, ${JSON.stringify(evaluation)}::jsonb,
          ${errorCode}::text, ${null}::text, ${failureSubCode}::text,
          ${retried === null ? 0 : 1}::smallint, ${retried}::text
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "accepted",
        "failed",
        "claim_lost",
        "not_found",
        "stale",
        "invalid_input",
      ] as const);
      if (outcome === "not_found") return { outcome: "stale" };
      if (outcome === "invalid_input") return { outcome: "unavailable" };
      const candidateEvaluationId = uuid(value.candidateEvaluationId);
      return Object.freeze({
        ...(candidateEvaluationId === null
          ? {}
          : { evaluationId: candidateEvaluationId }),
        outcome,
      }) as SettleSourcingEvaluationResult;
    },

    async loadSourcingEvaluationAttemptState(input) {
      const value = databaseResult(
        await execute`select private.load_sourcing_candidate_evaluation_attempt_state(
          ${input.attemptId}::uuid, ${input.claimToken}::uuid
        ) as result`,
      );
      const outcome = closedOutcome(value, [
        "accepted",
        "failed",
        "unsettled",
        "claim_lost",
        "not_found",
      ] as const);
      const candidateEvaluationId = uuid(value.candidateEvaluationId);
      return Object.freeze({
        ...(candidateEvaluationId === null
          ? {}
          : { evaluationId: candidateEvaluationId }),
        outcome: outcome === "not_found" ? "claim_lost" : outcome,
      }) as LoadSourcingEvaluationAttemptStateResult;
    },
  };
  return Object.freeze(repository);
}
