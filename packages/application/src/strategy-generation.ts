import {
  strategyCrustdataGeneratedConformanceInputSchema,
  strategyCrustdataGeneratedConformanceInputV2Schema,
  strategyCrustdataGeneratedConformanceInputV3Schema,
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
  type StrategyGenerationOutputV1,
  type StrategyGenerationOutputV2,
  type StrategyGenerationOutputV3,
} from "@provena/contracts";
import {
  checksumStrategyContentV1,
  checksumStrategyContentV2,
  checksumStrategyContentV3,
  checksumStrategyGroundingV1,
  normalizeStrategyContentV1,
  normalizeStrategyContentV2,
  normalizeStrategyContentV3,
  normalizeStrategyGroundingManifestV1,
  normalizeStrategyGroundingManifestV2,
  normalizeStrategyGroundingManifestV3,
  strategyFiltersBoundLocation,
  type CompanyBrainCoverage,
  type CompanyBrainSection,
  type RoleBrainCoverage,
  type RoleBrainSection,
  type StrategyBooleanGroupV1,
  type StrategyBooleanGroupV2,
  type StrategyBooleanGroupV3,
  type StrategyCriterionV1,
  type StrategyEmploymentFilterLeafV1,
  type StrategyEmploymentFilterLeafV2,
  type StrategyEmploymentFilterLeafV3,
  type StrategyEmploymentPredicateGroupV1,
  type StrategyEmploymentPredicateGroupV2,
  type StrategyEmploymentPredicateGroupV3,
  type StrategyFilterLeafV1,
  type StrategyFilterLeafV3,
  type StrategyFiltersV1,
  type StrategyFiltersV2,
  type StrategyFiltersV3,
  type StrategyHardConstraintV1,
  type StrategyHardConstraintV2,
  type StrategyHardConstraintV3,
  type StrategyRadiusFilterLeafV1,
  type StrategySameEmploymentGroupV1,
  type StrategySameEmploymentGroupV2,
  type StrategySameEmploymentGroupV3,
  type StrategySameEmploymentHardConstraintV1,
  type StrategySameEmploymentHardConstraintV2,
  type StrategySameEmploymentHardConstraintV3,
  type StrategyRetrievalWarningCode,
  type StrategyValidationErrorCode,
} from "@provena/domain";

import { strategyRankedRoutesWithUngroundedQueries } from "./strategy-ranked-route-grounding.ts";
import {
  checksumStrategyCrustCapabilityContextV1,
  parseStrategyCrustCapabilityContextV1,
  type StrategyCrustCapabilityContextV1,
} from "./strategy-capability-context.ts";
import { compileAndValidateStrategyAfterState } from "./strategy-execution.ts";
import { strategyCompanyCohortIsGrounded } from "./strategy-company-cohort.ts";

export const strategyGenerationErrorCodes = Object.freeze([
  "input_too_large",
  "provider_not_configured",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_incomplete",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "strategy_checksum_mismatch",
  "strategy_input_invalid",
  "strategy_output_invalid",
  "strategy_sources_invalid",
] as const);

export type StrategyGenerationErrorCode =
  (typeof strategyGenerationErrorCodes)[number];

export const strategyGenerationMappingContractId =
  strategyCrustdataMappingContractId;

export type StrategyGenerationInvocationMetadata = Readonly<{
  inputTokenCount: number;
  outputTokenCount: number;
  providerResponseId: string | null;
  usageMeasurementStatus: "reported" | "unknown";
}>;

export type StrategyGenerationEvidenceItem = Readonly<{
  contentChecksum: string;
  coordinates: Readonly<{ latitude: number; longitude: number }> | null;
  ordinal: number;
  section: string;
  /** Per-request opaque alias. This must never be a database identifier. */
  sourceKey: string;
  text: string;
}>;

/**
 * Measured pool sizes of the previous candidate's retrieval routes. A
 * regeneration receives them so it can tighten or broaden routes toward the
 * reviewed target range; counts are provider totals, never profiles.
 */
export type StrategyGenerationPoolEvidenceV1 = Readonly<{
  schemaVersion: 1;
  /** The regeneration this evidence informs: 1 or 2. */
  iteration: number;
  targetRange: Readonly<{ maximum: number; minimum: number }>;
  /**
   * The measured candidate's exact hard constraints, so a regeneration can
   * keep them byte for byte instead of rebuilding them from the Brains.
   */
  hardConstraints?: readonly StrategyHardConstraintV3[];
  /**
   * The measured candidate's hard_exclude and penalty criteria with the
   * source keys that ground them, so a regeneration keeps every anti-pattern
   * covered while it changes routes. Absent when it had none.
   */
  coverageCriteria?: readonly Readonly<{
    criterion: StrategyCriterionV1;
    sourceKeys: readonly string[];
  }>[];
  routes: readonly Readonly<{
    band: "too_broad" | "too_narrow" | "unavailable" | "within_range";
    intent: string | null;
    /** The measured route's kind, so a regeneration keeps a ranked route ranked. */
    kind?: NonNullable<StrategyFiltersV3["routes"]>[number]["kind"];
    /**
     * A company_cohort route's cohort as the measured candidate wrote it, so a
     * regeneration can return it exactly: its count is an upper bound.
     */
    companyCohort?: Readonly<
      Pick<
        Extract<
          NonNullable<StrategyFiltersV3["routes"]>[number],
          { kind: "company_cohort" }
        >,
        "companyQuery" | "employment" | "leftWithinMonths"
      >
    >;
    routeId: string | null;
    totalCount: number | null;
  }>[];
}>;

type ExactStrategyGenerationInputBase = Readonly<{
  asOfDate: string;
  /** Present only on a pool-refinement regeneration. */
  poolEvidence?: StrategyGenerationPoolEvidenceV1;
  /**
   * Present only on a retry after a refused candidate of the same refinement
   * cycle: the closed validation code that refused it.
   */
  previousRefusal?: Readonly<{
    iteration: number;
    validationErrorCode: StrategyGenerationValidationErrorCode;
  }>;
  company: Readonly<{ id: string; name: string }>;
  companyBrain: Readonly<{
    coverage: Readonly<Record<CompanyBrainSection, CompanyBrainCoverage>>;
    id: string;
    items: readonly (StrategyGenerationEvidenceItem &
      Readonly<{ section: CompanyBrainSection }>)[];
    versionId: string;
    versionNumber: number;
  }>;
  prompt: Readonly<{
    id: string;
    model: string;
    outputSchema: unknown;
    schemaHash: string;
    schemaVersion: 1;
    template: string;
  }>;
  role: Readonly<{ id: string; title: string }>;
  roleBrain: Readonly<{
    coverage: Readonly<Record<RoleBrainSection, RoleBrainCoverage>>;
    id: string;
    items: readonly (StrategyGenerationEvidenceItem &
      Readonly<{ section: RoleBrainSection }>)[];
    versionId: string;
    versionNumber: number;
  }>;
  schemaVersion: 1;
}>;

export type ExactStrategyGenerationInput = ExactStrategyGenerationInputBase &
  (
    | Readonly<{
        capabilityContext?: never;
        capabilityContextChecksum?: never;
        strategy: Readonly<{
          id: string;
          mappingContractId: typeof strategyCrustdataMappingContractId;
        }>;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: Readonly<{
          id: string;
          mappingContractId: typeof strategyCrustdataMappingContractId;
        }>;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: Readonly<{
          id: string;
          mappingContractId: typeof strategyCrustdataMappingContractIdV2;
        }>;
      }>
    | Readonly<{
        capabilityContext: StrategyCrustCapabilityContextV1;
        capabilityContextChecksum: string;
        strategy: Readonly<{
          id: string;
          mappingContractId: typeof strategyCrustdataMappingContractIdV3;
        }>;
      }>
  );

export type StrategyGeneratorOutcome =
  | (StrategyGenerationInvocationMetadata &
      Readonly<{ outcome: "succeeded"; output: unknown }>)
  | (StrategyGenerationInvocationMetadata &
      Readonly<{
        errorCode: StrategyGenerationErrorCode;
        outcome: "failed";
      }>);

export interface StrategyGenerator {
  readonly generate: (
    input: ExactStrategyGenerationInput,
  ) => Promise<StrategyGeneratorOutcome>;
}

export type StrategyGenerationRequestCommand = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
  correlationId: string;
  expectedCompanyBrainVersionId: string;
  expectedRoleBrainVersionId: string;
  expectedStrategyLockVersion: number;
  expectedStrategyVersionId: string | null;
  idempotencyKey: string;
  roleId: string;
}>;

export type RetryStrategyGenerationCommand = StrategyGenerationRequestCommand &
  Readonly<{
    expectedStrategySnapshotChecksum: string | null;
    terminalJobId: string;
  }>;

export type StrategyGenerationCommandResult =
  | Readonly<{
      attemptNumber: number;
      companyId: string;
      correlationId: string;
      jobId: string;
      outcome: "created" | "replayed";
      outboxEventId: string;
      replayed: boolean;
      roleId: string;
      strategyId: string;
    }>
  | Readonly<{
      attemptNumber: null;
      companyId: null;
      correlationId: null;
      jobId: null;
      outcome:
        | "actor_forbidden"
        | "already_active"
        | "brain_schema_unavailable"
        | "company_brain_unavailable"
        | "idempotency_conflict"
        | "not_retryable"
        | "prompt_unavailable"
        | "rate_limited"
        | "retry_exhausted"
        | "retry_required"
        | "role_brain_not_approved"
        | "role_not_found"
        | "stale"
        | "strategy_current"
        | "strategy_root_missing";
      outboxEventId: null;
      replayed: false;
      roleId: null;
      strategyId: null;
    }>;

export interface StrategyGenerationCommandStore {
  readonly requestStrategyGeneration: (
    command: StrategyGenerationRequestCommand,
  ) => Promise<StrategyGenerationCommandResult>;
  readonly retryStrategyGeneration: (
    command: RetryStrategyGenerationCommand,
  ) => Promise<StrategyGenerationCommandResult>;
}

export type StrategyGenerationRequestError = Readonly<{
  code:
    | "strategy_generation_active"
    | "strategy_generation_brain_schema_unavailable"
    | "strategy_generation_company_brain_unavailable"
    | "strategy_generation_conflict"
    | "strategy_generation_forbidden"
    | "strategy_generation_not_retryable"
    | "strategy_generation_prompt_unavailable"
    | "strategy_generation_rate_limited"
    | "strategy_generation_retry_exhausted"
    | "strategy_generation_retry_required"
    | "strategy_generation_role_brain_not_approved"
    | "strategy_generation_role_not_found"
    | "strategy_generation_root_missing"
    | "strategy_generation_stale"
    | "strategy_generation_strategy_current";
  kind: "conflict" | "forbidden" | "not_found" | "rate_limited" | "unavailable";
}>;

export type RequestedStrategyGeneration = Readonly<{
  attemptNumber: number;
  companyId: string;
  correlationId: string;
  jobId: string;
  outboxEventId: string;
  roleId: string;
  strategyId: string;
  wasReplayed: boolean;
}>;

export type RequestStrategyGenerationResult =
  | Readonly<{ generation: RequestedStrategyGeneration; ok: true }>
  | Readonly<{ error: StrategyGenerationRequestError; ok: false }>;

export type RegisterStrategyWorkflowResult = Readonly<{
  jobStatus:
    | "cancelled"
    | "dead_lettered"
    | "failed"
    | "pending"
    | "processing"
    | "succeeded"
    | null;
  outcome:
    | "already_terminal"
    | "duplicate_delivery"
    | "not_found"
    | "registered"
    | "replayed";
  versionId: string | null;
}>;

export type StrategyGenerationClaim = Readonly<{
  aiRunId: string;
  executionAttemptNumber: number;
  jobId: string;
}>;

export type ClaimStrategyGenerationResult =
  | Readonly<{ claim: StrategyGenerationClaim; outcome: "claimed" }>
  | Readonly<{
      errorCode: string | null;
      outcome:
        | "already_terminal"
        | "busy"
        | "cancelled"
        | "not_found"
        | "prompt_retired"
        | "stale_input";
      versionId: string | null;
    }>
  | Readonly<{
      errorCode: null;
      outcome: "replayed";
      versionId: string;
    }>;

export type LoadStrategyGenerationInputResult =
  | Readonly<{ input: ExactStrategyGenerationInput; outcome: "loaded" }>
  | Readonly<{
      /**
       * `input_invalid`: the claimed input loaded but failed the loader's own
       * validation, which no retry can change.
       */
      outcome: "claim_lost" | "input_invalid" | "not_found" | "not_processing";
    }>;

export type CompleteStrategyGenerationCommand =
  StrategyGenerationInvocationMetadata &
    Readonly<{
      aiRunId: string;
      claimToken: string;
      contentChecksum: string;
      groundingChecksum: string;
      jobId: string;
      output:
        | StrategyGenerationOutputV1
        | StrategyGenerationOutputV2
        | StrategyGenerationOutputV3;
    }>;

export type CompleteStrategyGenerationResult = Readonly<{
  criterionCount: number;
  filterCount: number;
  outcome:
    | "claim_lost"
    | "created"
    | "invalid_content"
    | "prompt_retired"
    | "replayed"
    | "requester_revoked"
    | "role_or_company_inactive"
    | "stale_input";
  sourceCount: number;
  versionId: string | null;
  versionNumber: number | null;
}>;

export interface StrategyGenerationStore {
  readonly claimStrategyGeneration: (
    command: Readonly<{
      claimToken: string;
      correlationId: string;
      jobId: string;
      leaseSeconds: 120;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<ClaimStrategyGenerationResult>;
  readonly completeStrategyGeneration: (
    command: CompleteStrategyGenerationCommand,
  ) => Promise<CompleteStrategyGenerationResult>;
  readonly deadLetterStrategyGeneration: (
    command: Readonly<{
      correlationId: string;
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<
    Readonly<{
      outcome: "claim_lost" | "finalized" | "not_eligible" | "replayed";
    }>
  >;
  readonly failStrategyGeneration: (
    command: StrategyGenerationInvocationMetadata &
      Readonly<{
        aiRunId: string;
        claimToken: string;
        errorCode: StrategyGenerationErrorCode;
        jobId: string;
        retryable: boolean;
        /** The closed sub-code a validation refusal keeps on the attempt. */
        validationErrorCode: StrategyGenerationValidationErrorCode | null;
      }>,
  ) => Promise<
    Readonly<{
      jobStatus: "dead_lettered" | "failed" | "pending" | null;
      outcome: "claim_lost" | "dead_lettered" | "failed" | "retry_scheduled";
    }>
  >;
  readonly heartbeatStrategyGeneration: (
    command: Readonly<{
      claimToken: string;
      jobId: string;
      leaseSeconds: 120;
    }>,
  ) => Promise<
    Readonly<{ outcome: "claim_lost" | "extended" | "not_processing" }>
  >;
  readonly loadStrategyGenerationInput: (
    command: Readonly<{ claimToken: string; jobId: string }>,
  ) => Promise<LoadStrategyGenerationInputResult>;
  readonly registerStrategyWorkflowRun: (
    command: Readonly<{
      correlationId: string;
      jobId: string;
      outboxEventId: string;
      workflowRunId: string;
    }>,
  ) => Promise<RegisterStrategyWorkflowResult>;
}

export type RecoveredStrategyWork = Readonly<{
  jobId: string;
  outboxEventId: string | null;
  outcome:
    | "dead_lettered"
    | "dispatch_dead_lettered"
    | "requeued_expired"
    | "requeued_missing"
    | "requeued_preclaim";
}>;

export interface StrategyRecoveryStore {
  readonly recoverStrategyWork: (
    limit: number,
  ) => Promise<readonly RecoveredStrategyWork[]>;
}

export type RunStrategyGenerationResult = Readonly<{
  criterionCount: number;
  filterCount: number;
  jobId: string;
  outcome:
    | "already_terminal"
    | "busy"
    | "cancelled"
    | "completed"
    | "failed"
    | "not_found"
    | "retryable_failure"
    | "stale";
  sourceCount: number;
  validationErrorCode: StrategyGenerationValidationErrorCode | null;
  versionId: string | null;
  versionNumber: number | null;
  /** Visible review warnings; they never reject the generated Strategy. */
  warningCodes: readonly StrategyRetrievalWarningCode[];
}>;

export type StrategyGenerationValidationErrorCode =
  | "strategy_anti_pattern_coverage_invalid"
  | "strategy_company_cohort_ungrounded"
  | "strategy_coordinate_evidence_invalid"
  | "strategy_generation_envelope_invalid"
  | "strategy_generation_scope_invalid"
  | "strategy_mapping_invalid"
  | "strategy_route_query_ungrounded"
  | "strategy_source_manifest_invalid"
  | StrategyValidationErrorCode;

const canonicalUuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const lowercaseSha256Pattern = /^[0-9a-f]{64}$/u;

function validGenerationRequest(command: StrategyGenerationRequestCommand) {
  return (
    canonicalUuidPattern.test(command.actorAuthUserId) &&
    canonicalUuidPattern.test(command.actorMemberId) &&
    canonicalUuidPattern.test(command.correlationId) &&
    canonicalUuidPattern.test(command.expectedCompanyBrainVersionId) &&
    canonicalUuidPattern.test(command.expectedRoleBrainVersionId) &&
    canonicalUuidPattern.test(command.idempotencyKey) &&
    canonicalUuidPattern.test(command.roleId) &&
    Number.isSafeInteger(command.expectedStrategyLockVersion) &&
    command.expectedStrategyLockVersion >= 0 &&
    (command.expectedStrategyVersionId === null ||
      canonicalUuidPattern.test(command.expectedStrategyVersionId))
  );
}

const requestErrors = Object.freeze({
  actor_forbidden: {
    code: "strategy_generation_forbidden",
    kind: "forbidden",
  },
  already_active: {
    code: "strategy_generation_active",
    kind: "conflict",
  },
  brain_schema_unavailable: {
    code: "strategy_generation_brain_schema_unavailable",
    kind: "unavailable",
  },
  company_brain_unavailable: {
    code: "strategy_generation_company_brain_unavailable",
    kind: "unavailable",
  },
  idempotency_conflict: {
    code: "strategy_generation_conflict",
    kind: "conflict",
  },
  not_retryable: {
    code: "strategy_generation_not_retryable",
    kind: "conflict",
  },
  prompt_unavailable: {
    code: "strategy_generation_prompt_unavailable",
    kind: "unavailable",
  },
  rate_limited: {
    code: "strategy_generation_rate_limited",
    kind: "rate_limited",
  },
  retry_exhausted: {
    code: "strategy_generation_retry_exhausted",
    kind: "conflict",
  },
  retry_required: {
    code: "strategy_generation_retry_required",
    kind: "conflict",
  },
  role_brain_not_approved: {
    code: "strategy_generation_role_brain_not_approved",
    kind: "unavailable",
  },
  role_not_found: {
    code: "strategy_generation_role_not_found",
    kind: "not_found",
  },
  stale: {
    code: "strategy_generation_stale",
    kind: "conflict",
  },
  strategy_current: {
    code: "strategy_generation_strategy_current",
    kind: "conflict",
  },
  strategy_root_missing: {
    code: "strategy_generation_root_missing",
    kind: "unavailable",
  },
} as const satisfies Record<
  Exclude<StrategyGenerationCommandResult["outcome"], "created" | "replayed">,
  StrategyGenerationRequestError
>);

function invalidRequestResult(): RequestStrategyGenerationResult {
  return Object.freeze({
    error: requestErrors.idempotency_conflict,
    ok: false,
  });
}

function mapGenerationRequest(
  result: StrategyGenerationCommandResult,
): RequestStrategyGenerationResult {
  if (result.outcome !== "created" && result.outcome !== "replayed") {
    return Object.freeze({ error: requestErrors[result.outcome], ok: false });
  }
  return Object.freeze({
    generation: Object.freeze({
      attemptNumber: result.attemptNumber,
      companyId: result.companyId,
      correlationId: result.correlationId,
      jobId: result.jobId,
      outboxEventId: result.outboxEventId,
      roleId: result.roleId,
      strategyId: result.strategyId,
      wasReplayed: result.replayed,
    }),
    ok: true,
  });
}

export async function requestStrategyGeneration(
  store: StrategyGenerationCommandStore,
  command: StrategyGenerationRequestCommand,
): Promise<RequestStrategyGenerationResult> {
  if (!validGenerationRequest(command)) return invalidRequestResult();
  return mapGenerationRequest(await store.requestStrategyGeneration(command));
}

export async function retryStrategyGeneration(
  store: StrategyGenerationCommandStore,
  command: RetryStrategyGenerationCommand,
): Promise<RequestStrategyGenerationResult> {
  if (
    !validGenerationRequest(command) ||
    (command.expectedStrategySnapshotChecksum === null) !==
      (command.expectedStrategyVersionId === null) ||
    (command.expectedStrategySnapshotChecksum !== null &&
      !lowercaseSha256Pattern.test(command.expectedStrategySnapshotChecksum)) ||
    !canonicalUuidPattern.test(command.terminalJobId)
  ) {
    return invalidRequestResult();
  }
  return mapGenerationRequest(await store.retryStrategyGeneration(command));
}

const unknownInvocationMetadata: StrategyGenerationInvocationMetadata =
  Object.freeze({
    inputTokenCount: 0,
    outputTokenCount: 0,
    providerResponseId: null,
    usageMeasurementStatus: "unknown",
  });

// Keep provider-reported usage inside the checked PostgreSQL/workspace ABI.
// This is deliberately much larger than any approved model budget; P5 owns the
// tighter execution cap.
const maximumPersistedTokenCount = 100_000_000;
const maximumPostgresInteger = 2_147_483_647;

function validInvocationMetadata(
  metadata: StrategyGenerationInvocationMetadata,
): boolean {
  return (
    Number.isSafeInteger(metadata.inputTokenCount) &&
    metadata.inputTokenCount >= 0 &&
    metadata.inputTokenCount <= maximumPersistedTokenCount &&
    Number.isSafeInteger(metadata.outputTokenCount) &&
    metadata.outputTokenCount >= 0 &&
    metadata.outputTokenCount <= maximumPersistedTokenCount &&
    metadata.inputTokenCount + metadata.outputTokenCount <=
      maximumPostgresInteger &&
    (metadata.providerResponseId === null ||
      (metadata.providerResponseId.trim() === metadata.providerResponseId &&
        metadata.providerResponseId.length >= 1 &&
        metadata.providerResponseId.length <= 255)) &&
    (metadata.usageMeasurementStatus === "reported" ||
      (metadata.usageMeasurementStatus === "unknown" &&
        metadata.inputTokenCount === 0 &&
        metadata.outputTokenCount === 0))
  );
}

const strategyGenerationErrorCodeSet = new Set<string>(
  strategyGenerationErrorCodes,
);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(
  value: Record<string, unknown>,
  expected: readonly string[],
): boolean {
  const actual = Object.keys(value).sort();
  const sorted = [...expected].sort();
  return (
    actual.length === sorted.length &&
    actual.every((key, index) => key === sorted[index])
  );
}

/**
 * Validate untrusted generator output and emit the canonical persisted form.
 * The provider JSON Schema cannot express every ordering and cross-field rule,
 * so this boundary delegates those rules to the domain normalizers.
 */
export function normalizeStrategyGenerationProviderOutput(
  value: unknown,
  mappingContractId:
    | typeof strategyCrustdataMappingContractId
    | typeof strategyCrustdataMappingContractIdV2
    | typeof strategyCrustdataMappingContractIdV3 = strategyCrustdataMappingContractId,
): NormalizeStrategyGenerationProviderOutputResult {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["content", "grounding", "schemaVersion"]) ||
    value.schemaVersion !== 1
  ) {
    return Object.freeze({
      errorCode: "strategy_generation_envelope_invalid" as const,
      ok: false as const,
    });
  }
  if (mappingContractId === strategyCrustdataMappingContractId) {
    const content = normalizeStrategyContentV1(value.content);
    if (!content.ok)
      return Object.freeze({ errorCode: content.error.code, ok: false });
    const grounding = normalizeStrategyGroundingManifestV1(
      value.grounding,
      content.value,
      "brain_generation",
    );
    if (!grounding.ok)
      return Object.freeze({ errorCode: grounding.error.code, ok: false });
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        content: content.value,
        grounding: grounding.value,
        schemaVersion: 1 as const,
      }),
    });
  }
  if (mappingContractId === strategyCrustdataMappingContractIdV3) {
    const content = normalizeStrategyContentV3(value.content);
    if (!content.ok)
      return Object.freeze({ errorCode: content.error.code, ok: false });
    const grounding = normalizeStrategyGroundingManifestV3(
      value.grounding,
      content.value,
      "brain_generation",
    );
    if (!grounding.ok)
      return Object.freeze({ errorCode: grounding.error.code, ok: false });
    return Object.freeze({
      ok: true,
      value: Object.freeze({
        content: content.value,
        grounding: grounding.value,
        schemaVersion: 1 as const,
      }),
    });
  }
  const content = normalizeStrategyContentV2(value.content);
  if (!content.ok)
    return Object.freeze({ errorCode: content.error.code, ok: false });
  const grounding = normalizeStrategyGroundingManifestV2(
    value.grounding,
    content.value,
    "brain_generation",
  );
  if (!grounding.ok)
    return Object.freeze({ errorCode: grounding.error.code, ok: false });
  return Object.freeze({
    ok: true,
    value: Object.freeze({
      content: content.value,
      grounding: grounding.value,
      schemaVersion: 1 as const,
    }),
  });
}

export type NormalizeStrategyGenerationProviderOutputResult =
  | Readonly<{
      errorCode:
        "strategy_generation_envelope_invalid" | StrategyValidationErrorCode;
      ok: false;
    }>
  | Readonly<{
      ok: true;
      value:
        | StrategyGenerationOutputV1
        | StrategyGenerationOutputV2
        | StrategyGenerationOutputV3;
    }>;

/** Retry policy is application-owned and cannot be changed by an adapter. */
export function strategyGenerationErrorIsRetryable(
  errorCode: StrategyGenerationErrorCode,
): boolean {
  return (
    errorCode === "provider_rate_limited" ||
    errorCode === "provider_timeout" ||
    errorCode === "provider_unavailable"
  );
}

function normalizeGeneratorOutcome(value: unknown): StrategyGeneratorOutcome {
  if (
    !isRecord(value) ||
    (value.outcome !== "succeeded" && value.outcome !== "failed")
  ) {
    return Object.freeze({
      ...unknownInvocationMetadata,
      errorCode: "provider_unknown_failure",
      outcome: "failed",
    });
  }
  const metadata = {
    inputTokenCount: value.inputTokenCount,
    outputTokenCount: value.outputTokenCount,
    providerResponseId: value.providerResponseId,
    usageMeasurementStatus: value.usageMeasurementStatus,
  } as StrategyGenerationInvocationMetadata;
  if (!validInvocationMetadata(metadata)) {
    return Object.freeze({
      ...unknownInvocationMetadata,
      errorCode: "provider_unknown_failure",
      outcome: "failed",
    });
  }
  if (
    value.outcome === "succeeded" &&
    hasExactKeys(value, [
      "inputTokenCount",
      "outcome",
      "output",
      "outputTokenCount",
      "providerResponseId",
      "usageMeasurementStatus",
    ])
  ) {
    return Object.freeze({
      ...metadata,
      outcome: "succeeded",
      output: value.output,
    });
  }
  if (
    value.outcome === "failed" &&
    hasExactKeys(value, [
      "errorCode",
      "inputTokenCount",
      "outcome",
      "outputTokenCount",
      "providerResponseId",
      "usageMeasurementStatus",
    ]) &&
    typeof value.errorCode === "string" &&
    strategyGenerationErrorCodeSet.has(value.errorCode)
  ) {
    return Object.freeze({
      ...metadata,
      errorCode: value.errorCode as StrategyGenerationErrorCode,
      outcome: "failed",
    });
  }
  return Object.freeze({
    ...unknownInvocationMetadata,
    errorCode: "provider_unknown_failure",
    outcome: "failed",
  });
}

function safeRunResult(
  jobId: string,
  outcome: RunStrategyGenerationResult["outcome"],
  details: Partial<Omit<RunStrategyGenerationResult, "jobId" | "outcome">> = {},
): RunStrategyGenerationResult {
  return Object.freeze({
    criterionCount: details.criterionCount ?? 0,
    filterCount: details.filterCount ?? 0,
    jobId,
    outcome,
    sourceCount: details.sourceCount ?? 0,
    validationErrorCode: details.validationErrorCode ?? null,
    versionId: details.versionId ?? null,
    versionNumber: details.versionNumber ?? null,
    warningCodes: Object.freeze([...(details.warningCodes ?? [])]),
  });
}

function canonicalEvidenceByAlias(input: ExactStrategyGenerationInput) {
  const evidence = new Map<
    string,
    Readonly<{
      contentChecksum: string;
      sourceKind: "company_brain_item" | "role_brain_item";
    }>
  >();
  for (const [sourceKind, items] of [
    ["role_brain_item", input.roleBrain.items],
    ["company_brain_item", input.companyBrain.items],
  ] as const) {
    for (const item of items) {
      evidence.set(
        item.sourceKey,
        Object.freeze({
          contentChecksum: item.contentChecksum,
          sourceKind,
        }),
      );
    }
  }
  return evidence;
}

/**
 * Canonicalize metadata the application can derive from the model's choices.
 * The criterion array owns ordinals, and the per-request source alias owns the
 * checksum and kind. Unknown aliases remain untouched and fail validation.
 */
function canonicalizeStrategyGenerationMetadata(
  input: ExactStrategyGenerationInput,
  value: unknown,
): unknown {
  if (!isRecord(value)) return value;

  const content = value.content;
  let canonicalContent: unknown = content;
  if (isRecord(content) && isRecord(content.criteria)) {
    const criteria = content.criteria;
    if (Array.isArray(criteria.items)) {
      canonicalContent = {
        ...content,
        criteria: {
          ...criteria,
          items: criteria.items.map((item, ordinal) =>
            isRecord(item) ? { ...item, ordinal } : item,
          ),
        },
      };
    }
  }

  const grounding = value.grounding;
  let canonicalGrounding: unknown = grounding;
  if (isRecord(grounding) && Array.isArray(grounding.entries)) {
    const evidence = canonicalEvidenceByAlias(input);
    canonicalGrounding = {
      ...grounding,
      entries: grounding.entries.map((entry) => {
        if (!isRecord(entry) || !Array.isArray(entry.sources)) return entry;
        return {
          ...entry,
          sources: entry.sources.map((source) => {
            if (!isRecord(source) || typeof source.sourceKey !== "string") {
              return source;
            }
            const canonical = evidence.get(source.sourceKey);
            return canonical === undefined
              ? source
              : { ...source, ...canonical };
          }),
        };
      }),
    };
  }

  return {
    ...value,
    content: canonicalContent,
    grounding: canonicalGrounding,
  };
}

function sourceManifestIsExact(
  input: ExactStrategyGenerationInput,
  output:
    | StrategyGenerationOutputV1
    | StrategyGenerationOutputV2
    | StrategyGenerationOutputV3,
): boolean {
  const expected = new Map<
    string,
    Readonly<{ contentChecksum: string; sourceKind: string }>
  >();
  for (const [sourceKind, items] of [
    ["role_brain_item", input.roleBrain.items],
    ["company_brain_item", input.companyBrain.items],
  ] as const) {
    for (const item of items) {
      if (
        expected.has(item.sourceKey) ||
        canonicalUuidPattern.test(item.sourceKey)
      ) {
        return false;
      }
      expected.set(
        item.sourceKey,
        Object.freeze({ contentChecksum: item.contentChecksum, sourceKind }),
      );
    }
  }
  return output.grounding.entries.every((entry) =>
    entry.sources.every((source) => {
      const match = expected.get(source.sourceKey);
      return (
        match !== undefined &&
        match.sourceKind === source.sourceKind &&
        match.contentChecksum === source.contentChecksum
      );
    }),
  );
}

function generatedAntiPatternsAreCovered(
  input: ExactStrategyGenerationInput,
  output:
    | StrategyGenerationOutputV1
    | StrategyGenerationOutputV2
    | StrategyGenerationOutputV3,
): boolean {
  const required = input.roleBrain.items.filter(
    (item) => item.section === "anti_pattern",
  );
  if (required.length === 0) return true;

  const criteriaById = new Map(
    output.content.criteria.items.map((item) => [item.id, item] as const),
  );
  const covered = new Set<string>();
  for (const entry of output.grounding.entries) {
    if (entry.block !== "criteria") continue;
    const criterion = criteriaById.get(entry.itemKey);
    if (criterion === undefined || criterion.effect === "positive") continue;
    for (const source of entry.sources) {
      if (source.sourceKind !== "role_brain_item") continue;
      const antiPattern = required.find(
        (item) =>
          item.sourceKey === source.sourceKey &&
          item.contentChecksum === source.contentChecksum,
      );
      if (antiPattern !== undefined) covered.add(antiPattern.sourceKey);
    }
  }
  return required.every((item) => covered.has(item.sourceKey));
}

/**
 * A covered location rule is eligibility. An unbounded result is kept as a
 * visible review warning rather than a rejection.
 */
function generatedLocationRuleIsBounded(
  input: ExactStrategyGenerationInput,
  output:
    | StrategyGenerationOutputV1
    | StrategyGenerationOutputV2
    | StrategyGenerationOutputV3,
): boolean {
  const covered =
    input.roleBrain.coverage.location_rule === "covered" &&
    input.roleBrain.items.some((item) => item.section === "location_rule");
  return !covered || strategyFiltersBoundLocation(output.content.filters);
}

type StrategyFilterTreeNode =
  | StrategyBooleanGroupV1
  | StrategyBooleanGroupV2
  | StrategyEmploymentFilterLeafV1
  | StrategyEmploymentFilterLeafV2
  | StrategyEmploymentPredicateGroupV1
  | StrategyEmploymentPredicateGroupV2
  | StrategyFilterLeafV1
  | StrategySameEmploymentGroupV1
  | StrategySameEmploymentGroupV2
  | StrategySameEmploymentHardConstraintV1
  | StrategySameEmploymentHardConstraintV2
  | StrategyBooleanGroupV3
  | StrategyEmploymentFilterLeafV3
  | StrategyEmploymentPredicateGroupV3
  | StrategyFilterLeafV3
  | StrategySameEmploymentGroupV3
  | StrategySameEmploymentHardConstraintV3;

type StrategyCoordinateRadiusLeafV1 = StrategyRadiusFilterLeafV1 &
  Readonly<{
    center: Readonly<{
      kind: "coordinates";
      latitude: number;
      longitude: number;
    }>;
  }>;

function isCoordinateRadiusLeaf(
  node: StrategyFilterTreeNode,
): node is StrategyCoordinateRadiusLeafV1 {
  return node.kind === "radius" && node.center.kind === "coordinates";
}

function coordinateLeaves(
  filters: StrategyFiltersV1 | StrategyFiltersV2 | StrategyFiltersV3,
) {
  const leaves: StrategyCoordinateRadiusLeafV1[] = [];
  const visit = (node: StrategyFilterTreeNode): void => {
    if (node.kind === "all" || node.kind === "any") {
      node.children.forEach(visit);
      return;
    }
    if (
      node.kind === "same_employment" ||
      node.kind === "same_employment_hard"
    ) {
      visit(node.predicate);
      return;
    }
    if (isCoordinateRadiusLeaf(node)) {
      leaves.push(node);
    }
  };
  visit(filters.root);
  filters.hardConstraints.forEach(
    (
      constraint:
        | StrategyHardConstraintV1
        | StrategyHardConstraintV2
        | StrategyHardConstraintV3,
    ) => visit(constraint),
  );
  return Object.freeze(leaves);
}

function groundedCoordinateEvidence(
  input: ExactStrategyGenerationInput,
  output:
    | StrategyGenerationOutputV1
    | StrategyGenerationOutputV2
    | StrategyGenerationOutputV3,
) {
  const evidence = new Map<
    string,
    Readonly<{
      contentChecksum: string;
      latitude: number;
      longitude: number;
      sourceKey: string;
      sourceKind: "company_brain_item" | "role_brain_item";
    }>
  >();
  for (const leaf of coordinateLeaves(output.content.filters)) {
    const grounding = output.grounding.entries.find(
      (entry) => entry.block === "filters" && entry.itemKey === leaf.id,
    );
    let leafIsGrounded = false;
    for (const source of grounding?.sources ?? []) {
      if (
        source.sourceKind !== "company_brain_item" &&
        source.sourceKind !== "role_brain_item"
      ) {
        continue;
      }
      const items =
        source.sourceKind === "company_brain_item"
          ? input.companyBrain.items
          : input.roleBrain.items;
      const item = items.find(
        (candidate) =>
          candidate.sourceKey === source.sourceKey &&
          candidate.contentChecksum === source.contentChecksum,
      );
      const itemCoordinates = item?.coordinates;
      if (
        itemCoordinates == null ||
        itemCoordinates.latitude !== leaf.center.latitude ||
        itemCoordinates.longitude !== leaf.center.longitude
      ) {
        continue;
      }
      leafIsGrounded = true;
      const row = Object.freeze({
        contentChecksum: source.contentChecksum,
        latitude: itemCoordinates.latitude,
        longitude: itemCoordinates.longitude,
        sourceKey: source.sourceKey,
        sourceKind: source.sourceKind,
      });
      evidence.set(
        `${row.latitude}\u0000${row.longitude}\u0000${row.sourceKind}\u0000${row.sourceKey}`,
        row,
      );
    }
    if (!leafIsGrounded) return null;
  }
  return Object.freeze([...evidence.values()]);
}

/** Scope and capability-context integrity of one exact sensitive load. */
export async function strategyGenerationInputFailure(
  input: ExactStrategyGenerationInput,
  expected: Readonly<{ companyId: string; roleId: string }>,
): Promise<StrategyGenerationValidationErrorCode | null> {
  if (
    input.company.id !== expected.companyId ||
    input.role.id !== expected.roleId
  ) {
    return "strategy_generation_scope_invalid";
  }
  if (
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV2 ||
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV3 ||
    input.capabilityContext !== undefined ||
    input.capabilityContextChecksum !== undefined
  ) {
    const capabilityContext = parseStrategyCrustCapabilityContextV1(
      input.capabilityContext,
    );
    const capabilityContextChecksum = input.capabilityContextChecksum;
    if (
      capabilityContext === null ||
      typeof capabilityContextChecksum !== "string" ||
      !lowercaseSha256Pattern.test(capabilityContextChecksum) ||
      (await checksumStrategyCrustCapabilityContextV1(capabilityContext)) !==
        capabilityContextChecksum
    ) {
      return "strategy_mapping_invalid";
    }
  }
  return null;
}

/** Call the generator once; a thrown or malformed outcome is a closed failure. */
export async function invokeStrategyGenerator(
  generator: StrategyGenerator,
  input: ExactStrategyGenerationInput,
): Promise<StrategyGeneratorOutcome> {
  let generated: StrategyGeneratorOutcome;
  try {
    generated = await generator.generate(input);
  } catch {
    generated = Object.freeze({
      ...unknownInvocationMetadata,
      errorCode: "provider_unknown_failure" as const,
      outcome: "failed" as const,
    });
  }
  return normalizeGeneratorOutcome(generated);
}

export type ValidatedStrategyGenerationOutput =
  | Readonly<{
      contentChecksum: string;
      groundingChecksum: string;
      ok: true;
      output:
        | StrategyGenerationOutputV1
        | StrategyGenerationOutputV2
        | StrategyGenerationOutputV3;
      /** Visible review warnings; they never reject the generated Strategy. */
      warningCodes: readonly StrategyRetrievalWarningCode[];
    }>
  | Readonly<{
      errorCode: "strategy_output_invalid" | "strategy_sources_invalid";
      ok: false;
      validationErrorCode: StrategyGenerationValidationErrorCode;
    }>;

/**
 * The complete application validation of one successful provider output:
 * schema, exact sources, anti-pattern coverage, grounded coordinates, mapping
 * conformance, executable compilation and both checksums.
 */
export async function validateGeneratedStrategyOutput(
  input: ExactStrategyGenerationInput,
  providerOutput: unknown,
): Promise<ValidatedStrategyGenerationOutput> {
  const rejected = (
    errorCode: "strategy_output_invalid" | "strategy_sources_invalid",
    validationErrorCode: StrategyGenerationValidationErrorCode,
  ): ValidatedStrategyGenerationOutput =>
    Object.freeze({ errorCode, ok: false as const, validationErrorCode });
  const normalizedOutput = normalizeStrategyGenerationProviderOutput(
    canonicalizeStrategyGenerationMetadata(input, providerOutput),
    input.strategy.mappingContractId,
  );
  if (!normalizedOutput.ok) {
    return rejected("strategy_output_invalid", normalizedOutput.errorCode);
  }
  const output = normalizedOutput.value;
  if (!sourceManifestIsExact(input, output)) {
    return rejected(
      "strategy_sources_invalid",
      "strategy_source_manifest_invalid",
    );
  }
  if (!generatedAntiPatternsAreCovered(input, output)) {
    return rejected(
      "strategy_sources_invalid",
      "strategy_anti_pattern_coverage_invalid",
    );
  }
  // A ranked query steers which people surface, so every term must come from
  // the Brains or the Strategy's own literals, never from the model alone.
  if (
    strategyRankedRoutesWithUngroundedQueries(output.content.filters, [
      input.role.title,
      input.company.name,
      ...input.roleBrain.items.map((item) => item.text),
      ...input.companyBrain.items.map((item) => item.text),
    ]).length > 0
  ) {
    return rejected(
      "strategy_sources_invalid",
      "strategy_route_query_ungrounded",
    );
  }
  const brainCoordinateEvidence = groundedCoordinateEvidence(input, output);
  if (brainCoordinateEvidence === null) {
    return rejected(
      "strategy_sources_invalid",
      "strategy_coordinate_evidence_invalid",
    );
  }
  // A company-first route may name only companies the Company Brain states.
  if (
    output.content.filters.schemaVersion === 3 &&
    !strategyCompanyCohortIsGrounded(
      output.content.filters,
      input.companyBrain.items,
    )
  ) {
    return rejected(
      "strategy_sources_invalid",
      "strategy_company_cohort_ungrounded",
    );
  }
  const mappingSchema =
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV3
      ? strategyCrustdataGeneratedConformanceInputV3Schema
      : input.strategy.mappingContractId ===
          strategyCrustdataMappingContractIdV2
        ? strategyCrustdataGeneratedConformanceInputV2Schema
        : strategyCrustdataGeneratedConformanceInputSchema;
  const mapping = mappingSchema.safeParse({
    asOfDate: input.asOfDate,
    filters: output.content.filters,
    generationContext: {
      brainCoordinateEvidence,
      kind: "brain_generation",
    },
  });
  if (!mapping.success) {
    return rejected("strategy_output_invalid", "strategy_mapping_invalid");
  }

  const executable =
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV2 ||
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV3
      ? await compileAndValidateStrategyAfterState({
          asOfDateUtc: input.asOfDate,
          content: output.content,
          filtersSchemaVersion: output.content.filters.schemaVersion,
          mappingContractId: input.strategy.mappingContractId,
        })
      : null;
  if (executable !== null && !executable.ok) {
    return rejected("strategy_output_invalid", "strategy_mapping_invalid");
  }

  const contentChecksum =
    input.strategy.mappingContractId === strategyCrustdataMappingContractIdV3
      ? await checksumStrategyContentV3(
          output.content as StrategyGenerationOutputV3["content"],
          input.strategy.mappingContractId,
        )
      : input.strategy.mappingContractId ===
          strategyCrustdataMappingContractIdV2
        ? await checksumStrategyContentV2(
            output.content as StrategyGenerationOutputV2["content"],
            input.strategy.mappingContractId,
          )
        : await checksumStrategyContentV1(
            output.content as StrategyGenerationOutputV1["content"],
            input.strategy.mappingContractId,
          );
  const groundingChecksum = await checksumStrategyGroundingV1(output.grounding);
  return Object.freeze({
    contentChecksum,
    groundingChecksum,
    ok: true as const,
    output,
    warningCodes: Object.freeze(
      generatedLocationRuleIsBounded(input, output)
        ? []
        : ["strategy_location_rule_uncovered" as const],
    ),
  });
}

/** Map one persistence outcome to the content-free workflow result. */
export function strategyGenerationCompletionResult(
  jobId: string,
  completed: CompleteStrategyGenerationResult,
  warningCodes: readonly StrategyRetrievalWarningCode[],
): RunStrategyGenerationResult {
  if (completed.outcome === "created" || completed.outcome === "replayed") {
    return safeRunResult(jobId, "completed", {
      ...completed,
      warningCodes,
    });
  }
  if (
    completed.outcome === "claim_lost" ||
    completed.outcome === "stale_input"
  ) {
    return safeRunResult(jobId, "stale");
  }
  if (
    completed.outcome === "requester_revoked" ||
    completed.outcome === "role_or_company_inactive"
  ) {
    return safeRunResult(jobId, "cancelled");
  }
  return safeRunResult(jobId, "failed");
}

/** A content-free workflow result with every optional field defaulted. */
export function strategyGenerationRunResult(
  jobId: string,
  outcome: RunStrategyGenerationResult["outcome"],
  details: Partial<Omit<RunStrategyGenerationResult, "jobId" | "outcome">> = {},
): RunStrategyGenerationResult {
  return safeRunResult(jobId, outcome, details);
}

async function persistFailure(
  store: StrategyGenerationStore,
  claim: StrategyGenerationClaim,
  claimToken: string,
  failure: StrategyGenerationInvocationMetadata &
    Readonly<{
      errorCode: StrategyGenerationErrorCode;
    }>,
  validationErrorCode: StrategyGenerationValidationErrorCode | null = null,
): Promise<RunStrategyGenerationResult> {
  const failed = await store.failStrategyGeneration({
    aiRunId: claim.aiRunId,
    claimToken,
    errorCode: failure.errorCode,
    inputTokenCount: failure.inputTokenCount,
    jobId: claim.jobId,
    outputTokenCount: failure.outputTokenCount,
    providerResponseId: failure.providerResponseId,
    retryable: strategyGenerationErrorIsRetryable(failure.errorCode),
    usageMeasurementStatus: failure.usageMeasurementStatus,
    validationErrorCode,
  });
  if (failed.outcome === "claim_lost") {
    return safeRunResult(claim.jobId, "stale");
  }
  return safeRunResult(
    claim.jobId,
    failed.outcome === "retry_scheduled" ? "retryable_failure" : "failed",
    { validationErrorCode },
  );
}

/** Execute one fenced generation attempt without exposing its sensitive input. */
export async function runStrategyGeneration(
  store: StrategyGenerationStore,
  generator: StrategyGenerator,
  command: Readonly<{
    claimToken: string;
    companyId: string;
    correlationId: string;
    jobId: string;
    outboxEventId: string;
    roleId: string;
    workflowRunId: string;
  }>,
): Promise<RunStrategyGenerationResult> {
  if (
    !canonicalUuidPattern.test(command.claimToken) ||
    !canonicalUuidPattern.test(command.companyId) ||
    !canonicalUuidPattern.test(command.correlationId) ||
    !canonicalUuidPattern.test(command.jobId) ||
    !canonicalUuidPattern.test(command.outboxEventId) ||
    !canonicalUuidPattern.test(command.roleId) ||
    command.workflowRunId.trim() !== command.workflowRunId ||
    command.workflowRunId.length < 1 ||
    command.workflowRunId.length > 255
  ) {
    return safeRunResult(command.jobId, "not_found");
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
    return safeRunResult(command.jobId, "completed", {
      versionId: claimed.versionId,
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
    return safeRunResult(command.jobId, mapped[claimed.outcome]);
  }
  const { claim } = claimed;
  const loaded = await store.loadStrategyGenerationInput({
    claimToken: command.claimToken,
    jobId: command.jobId,
  });
  if (loaded.outcome === "input_invalid") {
    return persistFailure(store, claim, command.claimToken, {
      ...unknownInvocationMetadata,
      errorCode: "strategy_input_invalid",
    });
  }
  if (loaded.outcome !== "loaded") {
    return safeRunResult(
      command.jobId,
      loaded.outcome === "not_found" ? "not_found" : "stale",
    );
  }
  const inputFailure = await strategyGenerationInputFailure(
    loaded.input,
    command,
  );
  if (inputFailure !== null) {
    return persistFailure(
      store,
      claim,
      command.claimToken,
      {
        ...unknownInvocationMetadata,
        errorCode: "strategy_sources_invalid",
      },
      inputFailure,
    );
  }

  const generated = await invokeStrategyGenerator(generator, loaded.input);
  if (generated.outcome === "failed") {
    return persistFailure(store, claim, command.claimToken, generated);
  }
  const validated = await validateGeneratedStrategyOutput(
    loaded.input,
    generated.output,
  );
  if (!validated.ok) {
    return persistFailure(
      store,
      claim,
      command.claimToken,
      {
        ...generated,
        errorCode: validated.errorCode,
      },
      validated.validationErrorCode,
    );
  }
  const { contentChecksum, groundingChecksum, output } = validated;
  const heartbeat = await store.heartbeatStrategyGeneration({
    claimToken: command.claimToken,
    jobId: command.jobId,
    leaseSeconds: 120,
  });
  if (heartbeat.outcome !== "extended") {
    return safeRunResult(command.jobId, "stale");
  }
  const completed = await store.completeStrategyGeneration({
    ...generated,
    aiRunId: claim.aiRunId,
    claimToken: command.claimToken,
    contentChecksum,
    groundingChecksum,
    jobId: command.jobId,
    output,
  });
  return strategyGenerationCompletionResult(
    command.jobId,
    completed,
    validated.warningCodes,
  );
}
