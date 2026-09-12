import {
  activateRoleForSourcingRequestSchema,
  sourcingContractVersion,
  sourcingProfessionalSearchProjectionV1,
  sourcingProfessionalSearchProjectionV2,
  sourcingRunPolicyV1,
  sourcingScoringPolicyVersion,
  sourcingScoringPolicyVersionV2,
  sourcingThresholdsVersion,
  startSourcingRunRequestSchema,
  type ActivateRoleForSourcingRequest,
  type ExactSourcingStrategyIdentity,
  type SourcingRunStatus,
  type SourcingRunRoutesEnvelope,
  type StartSourcingRunRequest,
} from "@provena/contracts";
import {
  canonicalStrategyJson,
  normalizeStrategyContentV3,
  type RoleLifecycleStatus,
} from "@provena/domain";

import {
  parseSourcingSearchAdmissionProofV2,
  type SourcingSearchAdmissionProofV2,
} from "./crust-capabilities.ts";
import {
  buildStrategyCrustdataRouteRequests,
  compileStrategyCrustdataRoutes,
  type PreparedStrategyCrustdataSearchRequest,
} from "./strategy-crustdata-compiler.ts";
import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  type StrategyCrustCapabilityContextV1,
} from "./strategy-capability-context.ts";
import {
  assessStrategyExecutionReadiness,
  type StrategyExecutionReadiness,
  type StrategyIndexedValueCheck,
} from "./strategy-execution.ts";

export type SourcingRunActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type ActivateRoleForSourcingCommand = SourcingRunActor &
  ActivateRoleForSourcingRequest;

export type PersistRoleSourcingActivationCommand =
  ActivateRoleForSourcingCommand;

export type RoleSourcingActivationPortResult =
  | Readonly<{
      activatedAt: Date;
      outcome: "activated" | "replayed";
      replayed: boolean;
      roleId: string;
      roleLockVersion: number;
      schemaVersion: 1;
    }>
  | Readonly<{
      outcome:
        | "already_active"
        | "company_brain_unavailable"
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "invalid_input"
        | "not_found"
        | "role_brain_not_approved"
        | "stale"
        | "strategy_missing"
        | "strategy_requires_compatibility_review"
        | "strategy_unapproved"
        | "strategy_upstream_stale"
        | "time_zone_required";
      schemaVersion: 1;
    }>;

export interface RoleSourcingActivationStore {
  readonly activateRoleForSourcing: (
    command: PersistRoleSourcingActivationCommand,
  ) => Promise<RoleSourcingActivationPortResult>;
}

export type ActivateRoleForSourcingErrorCode =
  | "role_activation_conflict"
  | "role_activation_forbidden"
  | "role_activation_invalid_request"
  | "role_activation_invalid_state"
  | "role_activation_not_found"
  | "role_activation_strategy_not_ready";

export type ActivateRoleForSourcingResult =
  | Readonly<{
      activation: Readonly<{
        activatedAt: Date;
        replayed: boolean;
        reviewedTimeZone: string;
        roleId: string;
        roleLockVersion: number;
      }>;
      ok: true;
      outcome: "activated" | "replayed";
    }>
  | Readonly<{
      error: Readonly<{
        code: ActivateRoleForSourcingErrorCode;
        kind: "conflict" | "forbidden" | "not_found" | "validation";
      }>;
      ok: false;
    }>;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const policyIdPattern = /^[a-z0-9][a-z0-9._:-]{0,127}$/u;
const timestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;

function validActor(actor: SourcingRunActor): boolean {
  return (
    canonicalUuidPattern.test(actor.actorAuthUserId) &&
    canonicalUuidPattern.test(actor.actorMemberId)
  );
}

function hasExactKeys(input: object, expected: readonly string[]): boolean {
  const actual = Object.keys(input).sort();
  return (
    actual.length === expected.length &&
    [...expected]
      .sort()
      .every((expectedKey, index) => expectedKey === actual[index])
  );
}

function activationRequest(
  command: ActivateRoleForSourcingCommand,
): ActivateRoleForSourcingRequest | null {
  if (
    !hasExactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "correlationId",
      "expectedRoleLockVersion",
      "expectedStrategy",
      "idempotencyKey",
      "reviewedTimeZone",
      "roleId",
    ])
  ) {
    return null;
  }
  const parsed = activateRoleForSourcingRequestSchema.safeParse({
    correlationId: command.correlationId,
    expectedRoleLockVersion: command.expectedRoleLockVersion,
    expectedStrategy: command.expectedStrategy,
    idempotencyKey: command.idempotencyKey,
    reviewedTimeZone: command.reviewedTimeZone,
    roleId: command.roleId,
  });
  return parsed.success ? parsed.data : null;
}

const activationErrors = Object.freeze({
  forbidden: Object.freeze({
    code: "role_activation_forbidden" as const,
    kind: "forbidden" as const,
  }),
  already_active: Object.freeze({
    code: "role_activation_invalid_state" as const,
    kind: "conflict" as const,
  }),
  company_brain_unavailable: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "role_activation_conflict" as const,
    kind: "conflict" as const,
  }),
  inactive: Object.freeze({
    code: "role_activation_invalid_state" as const,
    kind: "conflict" as const,
  }),
  invalid_input: Object.freeze({
    code: "role_activation_invalid_request" as const,
    kind: "validation" as const,
  }),
  not_found: Object.freeze({
    code: "role_activation_not_found" as const,
    kind: "not_found" as const,
  }),
  stale: Object.freeze({
    code: "role_activation_conflict" as const,
    kind: "conflict" as const,
  }),
  role_brain_not_approved: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  strategy_missing: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  strategy_requires_compatibility_review: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  strategy_unapproved: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  strategy_upstream_stale: Object.freeze({
    code: "role_activation_strategy_not_ready" as const,
    kind: "conflict" as const,
  }),
  time_zone_required: Object.freeze({
    code: "role_activation_invalid_request" as const,
    kind: "validation" as const,
  }),
});

/** Activate only through the transaction that rechecks non-lifecycle readiness. */
export async function activateRoleForSourcing(
  store: RoleSourcingActivationStore,
  command: ActivateRoleForSourcingCommand,
): Promise<ActivateRoleForSourcingResult> {
  const request = activationRequest(command);
  if (!validActor(command) || request === null) {
    return Object.freeze({
      error: Object.freeze({
        code: "role_activation_invalid_request" as const,
        kind: "validation" as const,
      }),
      ok: false as const,
    });
  }
  const result = await store.activateRoleForSourcing({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    ...request,
  });
  if (result.outcome === "activated" || result.outcome === "replayed") {
    return Object.freeze({
      activation: Object.freeze({
        activatedAt: result.activatedAt,
        replayed: result.replayed,
        reviewedTimeZone: request.reviewedTimeZone,
        roleId: result.roleId,
        roleLockVersion: result.roleLockVersion,
      }),
      ok: true as const,
      outcome: result.outcome,
    });
  }
  return Object.freeze({ error: activationErrors[result.outcome], ok: false });
}

export type SourcingRunFeedbackReadiness =
  | Readonly<{ outcome: "first_crust_run" }>
  | Readonly<{
      outcome: "accepted";
      strategyFeedbackReviewId: string;
    }>
  | Readonly<{ outcome: "required" | "stale" }>;

export type SourcingRunExecutionPolicy =
  | Readonly<{ outcome: "unavailable" }>
  | Readonly<{
      outcome: "available";
      /** The snapshot schema the active policy reads; it selects the projection. */
      profileSchemaVersion: 1 | 2;
      scoringCostPolicyId: string;
      scoringPolicyVersion:
        | typeof sourcingScoringPolicyVersion
        | typeof sourcingScoringPolicyVersionV2;
      scoringReservationMilliUsdPerCandidate: number;
    }>;

export const unavailableSourcingRunExecutionPolicy: SourcingRunExecutionPolicy =
  Object.freeze({ outcome: "unavailable" as const });

export type SourcingRunPreparation = Readonly<{
  accountContext: unknown;
  approved: boolean;
  asOfDateUtc: string;
  excludedLinkedInProfileUrls: readonly string[];
  executionPolicy: SourcingRunExecutionPolicy;
  feedbackReadiness: SourcingRunFeedbackReadiness;
  indexedValueChecks: readonly StrategyIndexedValueCheck[];
  maximumExclusions: number;
  roleActive: boolean;
  roleLockVersion: number;
  searchAdmissionProof: unknown;
  strategy: Readonly<{
    content: unknown;
    identity: ExactSourcingStrategyIdentity;
  }>;
  upstreamCurrent: boolean;
}>;

export type LoadSourcingRunPreparationCommand = SourcingRunActor &
  Readonly<{ roleId: string }>;

export type LoadSourcingRunPreparationResult =
  | Readonly<{
      outcome: "loaded";
      preparation: SourcingRunPreparation;
    }>
  | Readonly<{ outcome: "forbidden" | "not_found" | "unavailable" }>;

export type RequestSourcingRunCommand = SourcingRunActor &
  StartSourcingRunRequest;

export type PreparedSourcingRunIntent = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  asOfDateUtc: string;
  capabilityContext: StrategyCrustCapabilityContextV1;
  capabilityContextChecksum: string;
  correlationId: string;
  expectedRoleLockVersion: number;
  expectedStrategy: ExactSourcingStrategyIdentity;
  exclusionHash: string;
  idempotencyKey: string;
  indexedValueChecks: readonly StrategyIndexedValueCheck[];
  indexedValueChecksChecksum: string;
  maximumExclusions: number;
  preparedRequest: PreparedStrategyCrustdataSearchRequest;
  projectionHash: string;
  requestedBatchSize: number;
  reservedSearchMilliCredits: number;
  roleId: string;
  /**
   * The retrieval plan the database re-derives from the whole request and
   * the frozen Strategy version; building it first refuses an unexecutable
   * plan before any write.
   */
  routesEnvelope: SourcingRunRoutesEnvelope;
  scoringCostPolicyId: string;
  scoringMaximumMilliCredits: number;
  scoringPolicyVersion:
    typeof sourcingScoringPolicyVersion | typeof sourcingScoringPolicyVersionV2;
  searchAdmissionProof: SourcingSearchAdmissionProofV2;
  sourcingContractVersion: typeof sourcingContractVersion;
  strategyFeedbackReviewId: string | null;
  thresholdsVersion: typeof sourcingThresholdsVersion;
}>;

export type PersistSourcingRunCommand = PreparedSourcingRunIntent;

export type SourcingRunCommandPortResult =
  | Readonly<{
      correlationId: string;
      jobRunId: string;
      outboxEventId: string;
      outcome: "created" | "replayed";
      replayed: boolean;
      requestedBatchSize: number;
      requestHash: string;
      roleId: string;
      runNumber: number;
      schemaVersion: 1;
      sourcingRunId: string;
      status: "queued";
    }>
  | Readonly<{
      outcome:
        | "already_active"
        | "capability_stale"
        | "company_brain_unavailable"
        | "exclusion_capacity_reached"
        | "feedback_review_mismatch"
        | "feedback_required"
        | "feedback_review_required"
        | "forbidden"
        | "idempotency_conflict"
        | "inactive"
        | "indexed_values_stale"
        | "invalid_input"
        | "not_found"
        | "previous_run_incomplete"
        | "role_brain_not_approved"
        | "stale"
        | "stale_request"
        | "strategy_missing"
        | "strategy_requires_compatibility_review"
        | "strategy_unapproved"
        | "strategy_upstream_stale";
      schemaVersion: 1;
    }>;

export interface SourcingRunCommandStore {
  readonly loadSourcingRunPreparation: (
    command: LoadSourcingRunPreparationCommand,
  ) => Promise<LoadSourcingRunPreparationResult>;
  readonly startSourcingRun: (
    command: PersistSourcingRunCommand,
  ) => Promise<SourcingRunCommandPortResult>;
}

export type PrepareSourcingRunRequestInput = Readonly<{
  command: RequestSourcingRunCommand;
  preparation: SourcingRunPreparation;
}>;

export type PrepareSourcingRunRequestErrorCode =
  | "sourcing_run_account_not_ready"
  | "sourcing_run_capability_proof_invalid"
  | "sourcing_run_execution_unavailable"
  | "sourcing_run_feedback_required"
  | "sourcing_run_feedback_stale"
  | "sourcing_run_invalid_request"
  | "sourcing_run_request_invalid"
  | "sourcing_run_stale";

export type PrepareSourcingRunRequestResult =
  | Readonly<{ intent: PreparedSourcingRunIntent; ok: true }>
  | Readonly<{
      error: Readonly<{
        code: PrepareSourcingRunRequestErrorCode;
        kind: "conflict" | "unavailable" | "validation";
        readiness: StrategyExecutionReadiness | null;
      }>;
      ok: false;
    }>;

function startRequest(
  command: RequestSourcingRunCommand,
): StartSourcingRunRequest | null {
  if (
    !hasExactKeys(command, [
      "actorAuthUserId",
      "actorMemberId",
      "correlationId",
      "expectedRoleLockVersion",
      "expectedStrategy",
      "idempotencyKey",
      "requestedBatchSize",
      "roleId",
      "strategyFeedbackReviewId",
    ])
  ) {
    return null;
  }
  const parsed = startSourcingRunRequestSchema.safeParse({
    correlationId: command.correlationId,
    expectedRoleLockVersion: command.expectedRoleLockVersion,
    expectedStrategy: command.expectedStrategy,
    idempotencyKey: command.idempotencyKey,
    requestedBatchSize: command.requestedBatchSize,
    roleId: command.roleId,
    strategyFeedbackReviewId: command.strategyFeedbackReviewId,
  });
  return parsed.success ? parsed.data : null;
}

function sameStrategyIdentity(
  left: ExactSourcingStrategyIdentity,
  right: ExactSourcingStrategyIdentity,
): boolean {
  return (
    left.approvalId === right.approvalId &&
    left.companyBrainVersionId === right.companyBrainVersionId &&
    left.companyId === right.companyId &&
    left.contentChecksum === right.contentChecksum &&
    left.criteriaSchemaVersion === right.criteriaSchemaVersion &&
    left.filtersSchemaVersion === right.filtersSchemaVersion &&
    left.groundingChecksum === right.groundingChecksum &&
    left.mappingContractId === right.mappingContractId &&
    left.roleBrainVersionId === right.roleBrainVersionId &&
    left.strategyId === right.strategyId &&
    left.strategyRootLockVersion === right.strategyRootLockVersion &&
    left.strategyVersionId === right.strategyVersionId
  );
}

function preparationError(
  code: PrepareSourcingRunRequestErrorCode,
  kind: "conflict" | "unavailable" | "validation",
  readiness: StrategyExecutionReadiness | null = null,
): PrepareSourcingRunRequestResult & { ok: false } {
  return Object.freeze({
    error: Object.freeze({ code, kind, readiness }),
    ok: false as const,
  });
}

function coherentSearchEvidence(
  context: StrategyCrustCapabilityContextV1,
  proof: SourcingSearchAdmissionProofV2,
): boolean {
  return (
    context.search.status === "available" &&
    context.search.endpointAccess === "granted" &&
    context.search.observedAt === proof.observedAt &&
    context.search.expiresAt === proof.expiresAt &&
    context.search.creditsRemaining === proof.creditsRemaining &&
    context.search.effectiveRateLimitRpm === proof.effectiveRateLimitRpm &&
    context.search.tokenLimitRpm === proof.tokenLimitRpm &&
    context.search.selectedResponseFields.every(
      (field, index) => field === proof.selectedResponseFields[index],
    ) &&
    Date.parse(proof.expiresAt) > Date.parse(context.capturedAt)
  );
}

async function checksumCanonical(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function feedbackReviewId(
  posted: string | null,
  readiness: SourcingRunFeedbackReadiness,
): { ok: true; value: string | null } | { ok: false; stale: boolean } {
  if (readiness.outcome === "first_crust_run") {
    return posted === null
      ? { ok: true, value: null }
      : { ok: false, stale: true };
  }
  if (readiness.outcome === "accepted") {
    return posted === readiness.strategyFeedbackReviewId
      ? { ok: true, value: readiness.strategyFeedbackReviewId }
      : { ok: false, stale: true };
  }
  return { ok: false, stale: readiness.outcome === "stale" };
}

/** Canonicalize one exact server-loaded request without reading a clock or I/O. */
export async function prepareSourcingRunRequest(
  input: PrepareSourcingRunRequestInput,
): Promise<PrepareSourcingRunRequestResult> {
  const request = startRequest(input.command);
  if (!validActor(input.command) || request === null) {
    return preparationError("sourcing_run_invalid_request", "validation");
  }
  if (
    request.roleId !== input.command.roleId ||
    request.expectedRoleLockVersion !== input.preparation.roleLockVersion ||
    !sameStrategyIdentity(
      request.expectedStrategy,
      input.preparation.strategy.identity,
    )
  ) {
    return preparationError("sourcing_run_stale", "conflict");
  }
  if (input.preparation.executionPolicy.outcome !== "available") {
    return preparationError(
      "sourcing_run_execution_unavailable",
      "unavailable",
    );
  }
  const policy = input.preparation.executionPolicy;
  if (
    !policyIdPattern.test(policy.scoringCostPolicyId) ||
    !Number.isSafeInteger(policy.scoringReservationMilliUsdPerCandidate) ||
    policy.scoringReservationMilliUsdPerCandidate <= 0 ||
    !Number.isSafeInteger(
      policy.scoringReservationMilliUsdPerCandidate *
        request.requestedBatchSize,
    ) ||
    !(
      (policy.scoringPolicyVersion === sourcingScoringPolicyVersion &&
        policy.profileSchemaVersion === 1) ||
      (policy.scoringPolicyVersion === sourcingScoringPolicyVersionV2 &&
        (policy.profileSchemaVersion === 1 ||
          policy.profileSchemaVersion === 2))
    )
  ) {
    return preparationError(
      "sourcing_run_execution_unavailable",
      "unavailable",
    );
  }

  const readiness = await assessStrategyExecutionReadiness({
    accountContext: input.preparation.accountContext,
    approved: input.preparation.approved,
    asOfDateUtc: input.preparation.asOfDateUtc,
    content: input.preparation.strategy.content,
    exactVersionId: input.preparation.strategy.identity.strategyVersionId,
    filtersSchemaVersion:
      input.preparation.strategy.identity.filtersSchemaVersion,
    indexedValueChecks: input.preparation.indexedValueChecks,
    mappingContractId: input.preparation.strategy.identity.mappingContractId,
    roleActive: input.preparation.roleActive,
    upstreamCurrent: input.preparation.upstreamCurrent,
  });
  if (readiness.outcome !== "supported") {
    return preparationError(
      "sourcing_run_account_not_ready",
      readiness.outcome === "activation_required" ||
        readiness.outcome === "unapproved" ||
        readiness.outcome === "upstream_stale"
        ? "conflict"
        : "unavailable",
      readiness,
    );
  }

  const capabilityContext = parseStrategyCrustCapabilityContextV1(
    input.preparation.accountContext,
  );
  const searchAdmissionProof = parseSourcingSearchAdmissionProofV2(
    input.preparation.searchAdmissionProof,
  );
  if (
    capabilityContext === null ||
    searchAdmissionProof === null ||
    !timestampPattern.test(capabilityContext.capturedAt) ||
    capabilityContext.capturedAt.slice(0, 10) !==
      input.preparation.asOfDateUtc ||
    !coherentSearchEvidence(capabilityContext, searchAdmissionProof)
  ) {
    return preparationError(
      "sourcing_run_capability_proof_invalid",
      "unavailable",
    );
  }

  const review = feedbackReviewId(
    request.strategyFeedbackReviewId,
    input.preparation.feedbackReadiness,
  );
  if (!review.ok) {
    return preparationError(
      review.stale
        ? "sourcing_run_feedback_stale"
        : "sourcing_run_feedback_required",
      review.stale ? "conflict" : "unavailable",
    );
  }

  const content = normalizeStrategyContentV3(
    input.preparation.strategy.content,
  );
  const compiledRoutes = content.ok
    ? await compileStrategyCrustdataRoutes({
        compiled: readiness.compiled,
        filters: content.value.filters,
      })
    : null;
  if (compiledRoutes === null || !compiledRoutes.ok) {
    return preparationError("sourcing_run_request_invalid", "validation");
  }
  const routeRequests = await buildStrategyCrustdataRouteRequests({
    compiled: readiness.compiled,
    excludedLinkedInProfileUrls: input.preparation.excludedLinkedInProfileUrls,
    maximumExclusions: input.preparation.maximumExclusions,
    projection:
      policy.profileSchemaVersion === 2
        ? sourcingProfessionalSearchProjectionV2
        : sourcingProfessionalSearchProjectionV1,
    requestedBatchSize: request.requestedBatchSize,
    routes: compiledRoutes.value,
  });
  if (!routeRequests.ok) {
    return preparationError("sourcing_run_request_invalid", "validation");
  }
  const preparedRequest = Object.freeze({
    ok: true as const,
    value: routeRequests.value.whole,
  });
  const capabilityContextChecksum =
    await checksumStrategyCrustCapabilityContextV1(capabilityContext);
  const indexedValueChecks = Object.freeze(
    input.preparation.indexedValueChecks.map((check) =>
      Object.freeze({
        field: check.field,
        filterId: check.filterId,
        requestedValue: check.requestedValue,
        status: check.status,
        suggestions: Object.freeze([...check.suggestions]),
      }),
    ),
  );
  const indexedValueChecksChecksum =
    await checksumCanonical(indexedValueChecks);
  return Object.freeze({
    intent: Object.freeze({
      actorAuthUserId: input.command.actorAuthUserId,
      actorMemberId: input.command.actorMemberId,
      asOfDateUtc: input.preparation.asOfDateUtc,
      capabilityContext,
      capabilityContextChecksum,
      correlationId: request.correlationId,
      expectedRoleLockVersion: input.preparation.roleLockVersion,
      expectedStrategy: input.preparation.strategy.identity,
      exclusionHash: preparedRequest.value.exclusionHash,
      idempotencyKey: request.idempotencyKey,
      indexedValueChecks,
      indexedValueChecksChecksum,
      maximumExclusions: input.preparation.maximumExclusions,
      preparedRequest: preparedRequest.value,
      projectionHash: preparedRequest.value.projectionHash,
      requestedBatchSize: request.requestedBatchSize,
      reservedSearchMilliCredits:
        sourcingRunPolicyV1.searchCost
          .initialReservedMilliCreditsPerRequestedProfile *
        request.requestedBatchSize,
      roleId: request.roleId,
      routesEnvelope: routeRequests.value.envelope,
      scoringCostPolicyId: policy.scoringCostPolicyId,
      scoringMaximumMilliCredits:
        policy.scoringReservationMilliUsdPerCandidate *
        request.requestedBatchSize,
      scoringPolicyVersion: policy.scoringPolicyVersion,
      searchAdmissionProof,
      sourcingContractVersion,
      strategyFeedbackReviewId: review.value,
      thresholdsVersion: sourcingThresholdsVersion,
    }),
    ok: true as const,
  });
}

export type RequestSourcingRunErrorCode =
  | PrepareSourcingRunRequestErrorCode
  | "sourcing_run_active_exists"
  | "sourcing_run_conflict"
  | "sourcing_run_forbidden"
  | "sourcing_run_inactive"
  | "sourcing_run_not_found"
  | "sourcing_run_unavailable"
  | "sourcing_run_upstream_stale";

export type RequestSourcingRunResult =
  | Readonly<{
      ok: true;
      outcome: "created" | "replayed";
      run: Readonly<{
        correlationId: string;
        jobRunId: string;
        outboxEventId: string;
        replayed: boolean;
        requestedBatchSize: number;
        requestHash: string;
        roleId: string;
        runNumber: number;
        sourcingRunId: string;
        status: "queued";
      }>;
    }>
  | Readonly<{
      error: Readonly<{
        code: RequestSourcingRunErrorCode;
        kind:
          "conflict" | "forbidden" | "not_found" | "unavailable" | "validation";
        readiness: StrategyExecutionReadiness | null;
      }>;
      ok: false;
    }>;

const startErrors = Object.freeze({
  already_active: Object.freeze({
    code: "sourcing_run_active_exists" as const,
    kind: "conflict" as const,
  }),
  capability_stale: Object.freeze({
    code: "sourcing_run_capability_proof_invalid" as const,
    kind: "unavailable" as const,
  }),
  company_brain_unavailable: Object.freeze({
    code: "sourcing_run_upstream_stale" as const,
    kind: "conflict" as const,
  }),
  exclusion_capacity_reached: Object.freeze({
    code: "sourcing_run_request_invalid" as const,
    kind: "validation" as const,
  }),
  feedback_review_required: Object.freeze({
    code: "sourcing_run_feedback_required" as const,
    kind: "unavailable" as const,
  }),
  feedback_required: Object.freeze({
    code: "sourcing_run_feedback_required" as const,
    kind: "unavailable" as const,
  }),
  feedback_review_mismatch: Object.freeze({
    code: "sourcing_run_feedback_stale" as const,
    kind: "conflict" as const,
  }),
  forbidden: Object.freeze({
    code: "sourcing_run_forbidden" as const,
    kind: "forbidden" as const,
  }),
  idempotency_conflict: Object.freeze({
    code: "sourcing_run_conflict" as const,
    kind: "conflict" as const,
  }),
  inactive: Object.freeze({
    code: "sourcing_run_inactive" as const,
    kind: "conflict" as const,
  }),
  indexed_values_stale: Object.freeze({
    code: "sourcing_run_stale" as const,
    kind: "conflict" as const,
  }),
  invalid_input: Object.freeze({
    code: "sourcing_run_invalid_request" as const,
    kind: "validation" as const,
  }),
  not_found: Object.freeze({
    code: "sourcing_run_not_found" as const,
    kind: "not_found" as const,
  }),
  previous_run_incomplete: Object.freeze({
    code: "sourcing_run_active_exists" as const,
    kind: "conflict" as const,
  }),
  role_brain_not_approved: Object.freeze({
    code: "sourcing_run_upstream_stale" as const,
    kind: "conflict" as const,
  }),
  stale: Object.freeze({
    code: "sourcing_run_conflict" as const,
    kind: "conflict" as const,
  }),
  stale_request: Object.freeze({
    code: "sourcing_run_stale" as const,
    kind: "conflict" as const,
  }),
  strategy_missing: Object.freeze({
    code: "sourcing_run_not_found" as const,
    kind: "not_found" as const,
  }),
  strategy_requires_compatibility_review: Object.freeze({
    code: "sourcing_run_upstream_stale" as const,
    kind: "conflict" as const,
  }),
  strategy_unapproved: Object.freeze({
    code: "sourcing_run_upstream_stale" as const,
    kind: "conflict" as const,
  }),
  strategy_upstream_stale: Object.freeze({
    code: "sourcing_run_upstream_stale" as const,
    kind: "conflict" as const,
  }),
});

/** Load, canonicalize and persist one exact Run intent. No provider is called. */
export async function requestSourcingRun(
  store: SourcingRunCommandStore,
  command: RequestSourcingRunCommand,
): Promise<RequestSourcingRunResult> {
  const request = startRequest(command);
  if (!validActor(command) || request === null) {
    const invalid = preparationError(
      "sourcing_run_invalid_request",
      "validation",
    );
    return invalid;
  }
  const loaded = await store.loadSourcingRunPreparation({
    actorAuthUserId: command.actorAuthUserId,
    actorMemberId: command.actorMemberId,
    roleId: request.roleId,
  });
  if (loaded.outcome !== "loaded") {
    const error = {
      forbidden: {
        code: "sourcing_run_forbidden" as const,
        kind: "forbidden" as const,
      },
      not_found: {
        code: "sourcing_run_not_found" as const,
        kind: "not_found" as const,
      },
      unavailable: {
        code: "sourcing_run_unavailable" as const,
        kind: "unavailable" as const,
      },
    }[loaded.outcome];
    return Object.freeze({
      error: Object.freeze({ ...error, readiness: null }),
      ok: false as const,
    });
  }
  const prepared = await prepareSourcingRunRequest({
    command: { ...command, ...request },
    preparation: loaded.preparation,
  });
  if (!prepared.ok) return prepared;
  const persisted = await store.startSourcingRun(prepared.intent);
  if (persisted.outcome !== "created" && persisted.outcome !== "replayed") {
    return Object.freeze({
      error: Object.freeze({
        ...startErrors[persisted.outcome],
        readiness: null,
      }),
      ok: false as const,
    });
  }
  return Object.freeze({
    ok: true as const,
    outcome: persisted.outcome,
    run: Object.freeze({
      correlationId: persisted.correlationId,
      jobRunId: persisted.jobRunId,
      outboxEventId: persisted.outboxEventId,
      replayed: persisted.replayed,
      requestedBatchSize: persisted.requestedBatchSize,
      requestHash: persisted.requestHash,
      roleId: persisted.roleId,
      runNumber: persisted.runNumber,
      sourcingRunId: persisted.sourcingRunId,
      status: persisted.status,
    }),
  });
}

export type SourcingRunSummary = Readonly<{
  latestRun: Readonly<{
    asOfDateUtc: string;
    companyBrainVersionId: string;
    completedAt: Date | null;
    createdAt: Date;
    failureCode: string | null;
    id: string;
    netNewCount: number;
    qualifiedCount: number;
    requestHash: string;
    requestedBatchSize: number;
    returnedCount: number;
    roleBrainVersionId: string;
    runNumber: number;
    startedAt: Date | null;
    status: SourcingRunStatus;
    strategyFeedbackReviewId: string | null;
    strategyVersionId: string;
  }> | null;
  roleId: string;
  roleStatus: RoleLifecycleStatus;
}>;

export type LoadSourcingRunSummaryCommand = SourcingRunActor &
  Readonly<{ roleId: string }>;

export type LoadSourcingRunSummaryPortResult =
  | (SourcingRunSummary & Readonly<{ outcome: "ready"; schemaVersion: 1 }>)
  | Readonly<{
      outcome: "forbidden" | "not_found";
      schemaVersion: 1;
    }>;

export interface SourcingRunReadStore {
  readonly loadSourcingRunSummary: (
    command: LoadSourcingRunSummaryCommand,
  ) => Promise<LoadSourcingRunSummaryPortResult>;
}

export type LoadSourcingRunSummaryResult =
  | LoadSourcingRunSummaryPortResult
  | Readonly<{ outcome: "invalid_request" | "unavailable" }>;

/** Independently load the current real Run summary for the Sourcing boundary. */
export async function loadSourcingRunSummary(
  store: SourcingRunReadStore,
  command: LoadSourcingRunSummaryCommand,
): Promise<LoadSourcingRunSummaryResult> {
  if (!validActor(command) || !canonicalUuidPattern.test(command.roleId)) {
    return Object.freeze({ outcome: "invalid_request" as const });
  }
  try {
    return await store.loadSourcingRunSummary(command);
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  }
}
