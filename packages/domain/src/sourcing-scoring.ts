import {
  partialDateDayBounds,
  partialDateMonthSpan,
  wholeMonthsBetweenDays,
  type CalendarDay,
  type PartialCalendarDate,
  type PartialDateMonthSpan,
} from "./partial-date-months.ts";
import {
  isStrategyCriterionEvidenceKinds,
  type StrategyCriterionEvidenceKind,
} from "./strategy-criterion-evidence.ts";
import {
  canonicalStrategyJson,
  type StrategyCriteriaV1,
  type StrategyCriterionMagnitudeV1,
} from "./strategy.ts";

export const sourcingEvaluationSchemaVersion = 1 as const;
export const sourcingEvaluationInputSchemaVersionV2 = 2 as const;
export const sourcingScoringPolicyVersion = 1 as const;
export const sourcingScoringPolicyVersionV2 = 2 as const;
export const sourcingThresholdsVersion = 1 as const;
export const sourcingEvaluationInputMaximumUtf8Bytes = 64_000 as const;
/** The reviewed input contract's cap on professional evidence fields. */
export const sourcingEvaluationProfessionalEvidenceMaximum = 300 as const;
export const sourcingEvaluationInputTokenReservation = 64_000 as const;
export const sourcingEvaluationOutputTokenMaximum = 4_000 as const;

/**
 * The output-token cap and request deadline a scoring cost policy may pin for
 * one evidence stage, with the claim lease that holds that deadline twice (the
 * request and its one in-attempt retry) plus thirty seconds of settlement.
 */
export type SourcingScoringRequestLimits = Readonly<{
  claimLeaseSeconds: number;
  maximumOutputTokens: number;
  requestTimeoutMilliseconds: number;
}>;

export const sourcingScoringRequestLimitsStage1 = Object.freeze({
  claimLeaseSeconds: 90,
  maximumOutputTokens: sourcingEvaluationOutputTokenMaximum,
  requestTimeoutMilliseconds: 30_000,
} as const satisfies SourcingScoringRequestLimits);

/**
 * Stage 2 scores an enriched profile whose cited evidence is several times
 * longer. Measured String AI-sized requests produced up to 2,607 output tokens
 * in 19 seconds, and Run 9 reached the 4,000-token cap in 24 to 27 seconds.
 */
export const sourcingScoringRequestLimitsStage2 = Object.freeze({
  claimLeaseSeconds: 210,
  maximumOutputTokens: 8_000,
  requestTimeoutMilliseconds: 90_000,
} as const satisfies SourcingScoringRequestLimits);

/** The reviewed limits for an exact cap and deadline, or null. */
export function sourcingScoringRequestLimits(
  maximumOutputTokens: unknown,
  requestTimeoutMilliseconds: unknown,
): SourcingScoringRequestLimits | null {
  for (const limits of [
    sourcingScoringRequestLimitsStage1,
    sourcingScoringRequestLimitsStage2,
  ])
    if (
      limits.maximumOutputTokens === maximumOutputTokens &&
      limits.requestTimeoutMilliseconds === requestTimeoutMilliseconds
    )
      return limits;
  return null;
}

/** Policy v2 tier eligibility floors on rounded evidence coverage. */
export const sourcingScoringCoverageFloorsV2 = Object.freeze({
  tier1Minimum: "0.5000",
  tier2Minimum: "0.3500",
} as const);

/** Derived from snapshot dates and the Run's frozen as-of date, never a clock. */
export const sourcingDerivedTenureFieldIds = Object.freeze({
  company: "basic_profile.derived_company_tenure_months",
  currentRole: "basic_profile.derived_current_tenure_months",
} as const);

const fractionScale = BigInt(10_000);
const scoreScale = BigInt(10_000);
const zero = BigInt(0);
const scoreMaximumScaled = BigInt(100) * scoreScale;
const tier1CoverageFloorUnits = BigInt(5_000);
const tier2CoverageFloorUnits = BigInt(3_500);
const companyTenureGapMonthsMaximum = 3;
const sourceFieldIdPattern =
  /^(?:basic_profile|employment\.(?:current|past)\.\d{1,3}|education\.\d{1,2})\.[a-z][a-z0-9_]*$/u;
const criterionIdPattern = /^[a-z][a-z0-9_]{0,63}$/u;
const canonicalTextPattern = /^[^\p{Cc}\p{Cs}]+$/u;

export type SourcingEvaluationEvidenceAvailability =
  "absent" | "not_entitled" | "not_requested" | "present" | "unsupported";

export type SourcingEvaluationEvidenceField = Readonly<{
  availability: SourcingEvaluationEvidenceAvailability;
  fieldId: string;
  inputTruncated: boolean;
  sourceTruncated: boolean;
  valueJson: string | null;
}>;

export type SourcingEvaluationRubricCriterion = Readonly<{
  description: string;
  effect: "penalty" | "positive";
  id: string;
  label: string;
  magnitude: StrategyCriterionMagnitudeV1;
  ordinal: number;
}>;

/** A criterion as scored on one evidence scope under policy v2. */
export type SourcingEvaluationRubricCriterionV2 =
  SourcingEvaluationRubricCriterion &
    Readonly<{
      evidenceKinds: readonly StrategyCriterionEvidenceKind[];
      resolvableOnThisScope: boolean;
    }>;

export type SourcingCriterionEvidenceScope = Readonly<{
  criterionId: string;
  evidenceKinds: readonly StrategyCriterionEvidenceKind[];
  resolvableOnThisScope: boolean;
}>;

export type SourcingEvaluationTruncation = Readonly<{
  completeEnvelopeMaximumUtf8Bytes: typeof sourcingEvaluationInputMaximumUtf8Bytes;
  inputUtf8ByteMaximum: number;
  omittedCurrentEmploymentOrdinals: readonly number[];
  omittedEducationOrdinals: readonly number[];
  omittedPastEmploymentOrdinals: readonly number[];
  reservedManifestUtf8Bytes: number;
  reservedPromptUtf8Bytes: number;
}>;

export type SourcingEvaluationInputV1 = Readonly<{
  criteria: readonly SourcingEvaluationRubricCriterion[];
  professionalEvidence: readonly SourcingEvaluationEvidenceField[];
  schemaVersion: typeof sourcingEvaluationSchemaVersion;
  truncation: SourcingEvaluationTruncation;
}>;

/**
 * How a ranked retrieval route ranked this profile. It describes the Search
 * query, not the person: it is never professional evidence, no assessment can
 * cite it, and it never decides a criterion outcome.
 */
export type SourcingEvaluationRetrievalContext = Readonly<{
  fit: "possible" | "strong" | "weak" | null;
}>;

export type SourcingEvaluationInputV2 = Readonly<{
  criteria: readonly SourcingEvaluationRubricCriterionV2[];
  professionalEvidence: readonly SourcingEvaluationEvidenceField[];
  /** Present only for a result retrieved by a ranked route. */
  retrieval?: SourcingEvaluationRetrievalContext;
  schemaVersion: typeof sourcingEvaluationInputSchemaVersionV2;
  truncation: SourcingEvaluationTruncation;
}>;

export type SourcingEvaluationInput =
  SourcingEvaluationInputV1 | SourcingEvaluationInputV2;

export type SourcingEvaluationInputMeasurement<
  T extends SourcingEvaluationInput = SourcingEvaluationInput,
> = Readonly<{
  canonicalJson: string;
  canonicalUtf8ByteCount: number;
  completeEnvelopeUtf8ByteCount: number;
  input: T;
}>;

export type SourcingEvaluationEnvelopeOverhead = Readonly<{
  manifestUtf8ByteCount: number;
  promptUtf8ByteCount: number;
}>;

export type SourcingEvaluationEvidenceReference = Readonly<{
  fieldId: string;
  valueJson: string | null;
}>;

export type SourcingCriterionAssessment = Readonly<{
  criterionId: string;
  effect: "penalty" | "positive";
  evidence: readonly SourcingEvaluationEvidenceReference[];
  explanation: string;
  fulfillment: number;
  magnitude: StrategyCriterionMagnitudeV1;
  outcome: "matched" | "missed" | "not_applicable" | "unknown";
  severity: number;
}>;

export type SourcingEvaluationModelOutput = Readonly<{
  assessments: readonly SourcingCriterionAssessment[];
  reason: Readonly<{
    criterionIds: readonly string[];
    evidence: readonly SourcingEvaluationEvidenceReference[];
    text: string;
  }>;
  schemaVersion: typeof sourcingEvaluationSchemaVersion;
}>;

export type AcceptedSourcingCriterionAssessment = Readonly<{
  criterionId: string;
  effect: "penalty" | "positive";
  evidence: readonly SourcingEvaluationEvidenceField[];
  explanation: string;
  fulfillment: string;
  magnitude: StrategyCriterionMagnitudeV1;
  outcome: "matched" | "missed" | "not_applicable" | "unknown";
  severity: string;
}>;

type SourcingScoringCommonValue = Readonly<{
  assessments: readonly AcceptedSourcingCriterionAssessment[];
  evidenceCoverage: string;
  limitedEvidence: boolean;
  manualReviewRequired: boolean;
  reason: string;
  score: string;
  thresholdsVersion: typeof sourcingThresholdsVersion;
  tier: 1 | 2 | 3;
}>;

export type SourcingScoringAcceptedValue =
  | (SourcingScoringCommonValue &
      Readonly<{ scoringPolicyVersion: typeof sourcingScoringPolicyVersion }>)
  | (SourcingScoringCommonValue &
      Readonly<{
        needsEnrichedEvidence: boolean;
        scoringPolicyVersion: typeof sourcingScoringPolicyVersionV2;
        unresolvableWeight: number;
      }>);

export type SourcingScoringResult =
  | Readonly<{ ok: true; value: SourcingScoringAcceptedValue }>
  | Readonly<{
      error: Readonly<{
        code: SourcingScoringErrorCode;
        kind: "validation";
      }>;
      ok: false;
    }>;

export type SourcingScoringErrorCode =
  | "sourcing_scoring_criterion_mismatch"
  | "sourcing_scoring_duplicate_evidence"
  | "sourcing_scoring_evidence_claim_invalid"
  | "sourcing_scoring_evidence_reference_invalid"
  | "sourcing_scoring_fraction_invalid"
  | "sourcing_scoring_input_invalid"
  | "sourcing_scoring_input_too_large"
  | "sourcing_scoring_reason_invalid"
  | "sourcing_scoring_rubric_invalid"
  | "sourcing_scoring_unresolvable_criterion_resolved";

/**
 * Closed causes persisted on a failed scoring attempt beside its outcome:
 * the exact assessment validation refusal, the unreadable-output kind, the
 * provider-unavailable cause, a response cut at the pinned output-token cap,
 * a request deadline that elapsed after dispatch, or a database refusal of
 * output the application accepted.
 */
export const sourcingScoringFailureSubCodes = Object.freeze([
  "sourcing_scoring_criterion_mismatch",
  "sourcing_scoring_duplicate_evidence",
  "sourcing_scoring_evidence_claim_invalid",
  "sourcing_scoring_evidence_reference_invalid",
  "sourcing_scoring_fraction_invalid",
  "sourcing_scoring_input_invalid",
  "sourcing_scoring_reason_invalid",
  "sourcing_scoring_rubric_invalid",
  "sourcing_scoring_unresolvable_criterion_resolved",
  "sourcing_scoring_output_not_json",
  "sourcing_scoring_output_schema_invalid",
  "sourcing_scoring_output_shape_invalid",
  "provider_connection_lost",
  "provider_connection_not_established",
  "provider_http_conflict",
  "provider_http_server_error",
  "provider_response_server_error",
  "provider_output_token_limit",
  "provider_deadline_exceeded",
  "scorer_threw",
  "database_validation_refused",
] as const);

export type SourcingScoringFailureSubCode =
  (typeof sourcingScoringFailureSubCodes)[number];

/**
 * Provider-unavailable causes that may be retried once inside the same
 * paid-call fence: the provider answered with a failure status, the
 * connection was never established, or the connection was lost before any
 * response. The last is retryable only while the failed outcome carries no
 * usage and no response id; any sign that a response reached Provena makes
 * it ambiguous, and an elapsed deadline is never retried.
 */
export const sourcingScoringRetryableFailureSubCodes = Object.freeze([
  "provider_connection_lost",
  "provider_connection_not_established",
  "provider_http_conflict",
  "provider_http_server_error",
] as const satisfies readonly SourcingScoringFailureSubCode[]);

export type SourcingScoringRetryableFailureSubCode =
  (typeof sourcingScoringRetryableFailureSubCodes)[number];

export function isSourcingScoringFailureSubCode(
  value: unknown,
): value is SourcingScoringFailureSubCode {
  return sourcingScoringFailureSubCodes.includes(
    value as SourcingScoringFailureSubCode,
  );
}

export function isSourcingScoringRetryableFailureSubCode(
  value: unknown,
): value is SourcingScoringRetryableFailureSubCode {
  return sourcingScoringRetryableFailureSubCodes.includes(
    value as SourcingScoringRetryableFailureSubCode,
  );
}

export type BuildSourcingEvaluationInputResult<
  T extends SourcingEvaluationInput = SourcingEvaluationInputV1,
> =
  | Readonly<{ ok: true; value: SourcingEvaluationInputMeasurement<T> }>
  | Readonly<{
      error: Readonly<{
        code:
          | "sourcing_scoring_input_invalid"
          | "sourcing_scoring_input_too_large"
          | "sourcing_scoring_rubric_invalid";
        kind: "validation";
      }>;
      ok: false;
    }>;

export type SourcingSnapshotEvidenceValue = Readonly<{
  availability: SourcingEvaluationEvidenceAvailability;
  sourceFieldId: string;
  truncation: Readonly<{
    originalCodePoints: number | null;
    retainedCodePoints: number;
  }> | null;
  value: unknown;
}>;

export type SourcingProfessionalSnapshotForEvaluation = Readonly<{
  certifications: SourcingSnapshotEvidenceValue;
  /** Profile-enrich snapshots only; absent everywhere else. */
  devPlatform?: SourcingSnapshotEvidenceValue | undefined;
  currentEmployment: readonly Readonly<
    Record<string, unknown> & { ordinal: number; scope: "current" }
  >[];
  education: readonly Readonly<Record<string, unknown> & { ordinal: number }>[];
  headline: SourcingSnapshotEvidenceValue;
  honors: SourcingSnapshotEvidenceValue;
  location: Readonly<Record<string, unknown>>;
  normalizedTitle?: SourcingSnapshotEvidenceValue;
  pastEmployment: readonly Readonly<
    Record<string, unknown> & { ordinal: number; scope: "past" }
  >[];
  profileRanking?: SourcingSnapshotEvidenceValue;
  profileSummary: SourcingSnapshotEvidenceValue;
  profileUpdatedAt?: SourcingSnapshotEvidenceValue;
  schemaVersion: 1 | 2;
  skills: SourcingSnapshotEvidenceValue;
}>;

const topLevelEvidenceKeys = [
  "headline",
  "profileSummary",
  "skills",
  "honors",
  "certifications",
] as const;
const topLevelEvidenceKeysV2 = [
  ...topLevelEvidenceKeys,
  "normalizedTitle",
  "profileRanking",
  "profileUpdatedAt",
] as const;
const locationEvidenceKeys = ["raw", "city", "region", "country"] as const;
const employmentEvidenceKeys = [
  "companyName",
  "title",
  "description",
  "startDate",
  "endDate",
  "isPrimary",
  "industries",
  "companyType",
  "companyHeadcount",
] as const;
const employmentEvidenceKeysV2 = [
  ...employmentEvidenceKeys,
  "seniorityLevel",
  "functionCategory",
  "yearsAtCompanyRaw",
  "companyStatus",
  "companyHeadcountRange",
  "employmentType",
  "isDefault",
  "location",
] as const;
const educationEvidenceKeys = [
  "school",
  "degree",
  "fieldOfStudy",
  "description",
  "startDate",
  "endDate",
] as const;

const currentEmploymentMaximum = 8;
const pastEmploymentMaximum = 12;
const educationMaximum = 8;
const fieldValueCodePointMaximum = 2_000;

function invalid<T extends SourcingScoringErrorCode>(code: T) {
  return Object.freeze({
    error: Object.freeze({ code, kind: "validation" as const }),
    ok: false as const,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isCanonicalText(value: unknown, maximum: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value === value.trim().normalize("NFC") &&
    [...value].length <= maximum &&
    canonicalTextPattern.test(value)
  );
}

function isEvidenceValue(
  value: unknown,
): value is SourcingSnapshotEvidenceValue {
  if (
    !isRecord(value) ||
    !Object.hasOwn(value, "availability") ||
    !Object.hasOwn(value, "sourceFieldId") ||
    !Object.hasOwn(value, "truncation") ||
    !Object.hasOwn(value, "value") ||
    typeof value.sourceFieldId !== "string" ||
    !sourceFieldIdPattern.test(value.sourceFieldId) ||
    (value.availability !== "present" &&
      value.availability !== "absent" &&
      value.availability !== "not_entitled" &&
      value.availability !== "not_requested" &&
      value.availability !== "unsupported")
  ) {
    return false;
  }
  if (value.availability !== "present") {
    return value.value === null && value.truncation === null;
  }
  if (value.truncation === null) return true;
  return (
    isRecord(value.truncation) &&
    Number.isSafeInteger(value.truncation.retainedCodePoints) &&
    (value.truncation.retainedCodePoints as number) >= 1 &&
    (value.truncation.originalCodePoints === null ||
      (Number.isSafeInteger(value.truncation.originalCodePoints) &&
        (value.truncation.originalCodePoints as number) >=
          (value.truncation.retainedCodePoints as number)))
  );
}

/**
 * The weighted rubric. Accepts the whole Strategy block or the loader's
 * weighted projection, so ordinals must strictly increase but may skip the
 * hard exclusions. Those are retrieval eligibility gates enforced by Filters:
 * they never reach the model, the weighted denominator or coverage.
 */
function scoreableCriteria(
  criteria: StrategyCriteriaV1,
): readonly SourcingEvaluationRubricCriterion[] | null {
  if (
    criteria.schemaVersion !== 1 ||
    criteria.items.length < 1 ||
    criteria.items.length > 20
  )
    return null;
  const ids = new Set<string>();
  const scoreable: SourcingEvaluationRubricCriterion[] = [];
  let positiveCount = 0;
  let previousOrdinal = -1;
  for (const criterion of criteria.items) {
    if (
      !Number.isSafeInteger(criterion.ordinal) ||
      criterion.ordinal <= previousOrdinal ||
      criterion.ordinal > 19 ||
      !criterionIdPattern.test(criterion.id) ||
      ids.has(criterion.id) ||
      !isCanonicalText(criterion.label, 120) ||
      !isCanonicalText(criterion.description, 500)
    )
      return null;
    ids.add(criterion.id);
    previousOrdinal = criterion.ordinal;
    if (criterion.effect === "hard_exclude") {
      if (criterion.magnitude !== null || criterion.weightLabel !== null)
        return null;
      continue;
    }
    if (
      criterion.magnitude !== 1 &&
      criterion.magnitude !== 2 &&
      criterion.magnitude !== 3
    )
      return null;
    const expectedWeightLabel =
      criterion.magnitude === 1
        ? "low"
        : criterion.magnitude === 2
          ? "medium"
          : criterion.effect === "positive"
            ? "high"
            : "heavy";
    if (criterion.weightLabel !== expectedWeightLabel) return null;
    if (criterion.effect === "positive") positiveCount += 1;
    scoreable.push(
      Object.freeze({
        description: criterion.description,
        effect: criterion.effect,
        id: criterion.id,
        label: criterion.label,
        magnitude: criterion.magnitude,
        ordinal: criterion.ordinal,
      }),
    );
  }
  return positiveCount > 0 ? Object.freeze(scoreable) : null;
}

function utf8ByteCount(value: string): number {
  return new TextEncoder().encode(value).length;
}

function safeCanonicalJson(value: unknown): string | null {
  try {
    return canonicalStrategyJson(value);
  } catch {
    return null;
  }
}

function truncateString(value: string, maximum: number): string {
  return [...value].slice(0, maximum).join("");
}

function projectEvidence(raw: unknown): SourcingEvaluationEvidenceField | null {
  if (!isEvidenceValue(raw)) return null;
  if (raw.availability !== "present") {
    return Object.freeze({
      availability: raw.availability,
      fieldId: raw.sourceFieldId,
      inputTruncated: false,
      sourceTruncated: false,
      valueJson: null,
    });
  }
  const sourceJson = safeCanonicalJson(raw.value);
  if (sourceJson === null) return null;
  let valueJson: string | null = sourceJson;
  let inputTruncated = false;
  if (
    typeof raw.value === "string" &&
    [...raw.value].length > fieldValueCodePointMaximum
  ) {
    valueJson = JSON.stringify(
      truncateString(raw.value, fieldValueCodePointMaximum),
    );
    inputTruncated = true;
  } else if (utf8ByteCount(sourceJson) > fieldValueCodePointMaximum * 4) {
    valueJson = null;
    inputTruncated = true;
  }
  return Object.freeze({
    availability: raw.availability,
    fieldId: raw.sourceFieldId,
    inputTruncated,
    sourceTruncated: raw.truncation !== null,
    valueJson,
  });
}

function collectRecordEvidence(
  record: Readonly<Record<string, unknown>>,
  keys: readonly string[],
  target: SourcingEvaluationEvidenceField[],
): boolean {
  for (const key of keys) {
    const projected = projectEvidence(record[key]);
    if (projected === null) return false;
    target.push(projected);
  }
  return true;
}

function validOrdinals(
  records: readonly Readonly<Record<string, unknown> & { ordinal: number }>[],
): boolean {
  const seen = new Set<number>();
  return records.every(
    (record) =>
      Number.isSafeInteger(record.ordinal) &&
      record.ordinal >= 0 &&
      !seen.has(record.ordinal) &&
      (seen.add(record.ordinal), true),
  );
}

function omitFieldValues<T extends SourcingEvaluationInput>(
  input: T,
  fields: readonly SourcingEvaluationEvidenceField[],
  inputUtf8ByteMaximum: number,
  completeEnvelopeOverhead: number,
): SourcingEvaluationInputMeasurement<T> | null {
  const mutable = fields.map((field) => ({ ...field }));
  const measure = (): SourcingEvaluationInputMeasurement<T> => {
    const measuredInput = Object.freeze({
      ...input,
      professionalEvidence: Object.freeze(
        mutable.map((field) => Object.freeze({ ...field })),
      ),
    }) as T;
    const canonicalJson = canonicalStrategyJson(measuredInput);
    return Object.freeze({
      canonicalJson,
      canonicalUtf8ByteCount: utf8ByteCount(canonicalJson),
      completeEnvelopeUtf8ByteCount:
        utf8ByteCount(canonicalJson) + completeEnvelopeOverhead,
      input: measuredInput,
    });
  };
  let measured = measure();
  if (measured.canonicalUtf8ByteCount <= inputUtf8ByteMaximum) return measured;

  // Least-recent evidence loses its value first, while its stable field ID and
  // availability remain explicit. Current/recent employment is ordered first.
  for (let index = mutable.length - 1; index >= 0; index -= 1) {
    const field = mutable[index]!;
    if (field.valueJson === null) continue;
    field.valueJson = null;
    field.inputTruncated = true;
    measured = measure();
    if (measured.canonicalUtf8ByteCount <= inputUtf8ByteMaximum)
      return measured;
  }
  return null;
}

type EmploymentForEvaluation = Readonly<
  Record<string, unknown> & { ordinal: number; scope: "current" | "past" }
>;

function presentPartialDate(value: unknown): PartialCalendarDate | null {
  if (
    !isEvidenceValue(value) ||
    value.availability !== "present" ||
    !isRecord(value.value)
  )
    return null;
  const precision = value.value.precision;
  const text = value.value.value;
  if (
    (precision !== "year" && precision !== "month" && precision !== "day") ||
    typeof text !== "string"
  )
    return null;
  const date = Object.freeze({ precision, value: text });
  return partialDateDayBounds(date) === null ? null : date;
}

function presentText(value: unknown): string | null {
  return isEvidenceValue(value) &&
    value.availability === "present" &&
    typeof value.value === "string"
    ? value.value
    : null;
}

function compareDays(left: CalendarDay, right: CalendarDay): number {
  return (
    left.year - right.year || left.month - right.month || left.day - right.day
  );
}

/**
 * Tenure spans derived from employment dates at the frozen as-of date. The
 * current role is the lowest-ordinal current employment with a start date.
 * Company tenure walks back through same-named employments whose end falls
 * within three months of the running start; overlaps always join.
 */
export function deriveSourcingTenureMonthSpans(
  snapshot: Pick<
    SourcingProfessionalSnapshotForEvaluation,
    "currentEmployment" | "pastEmployment"
  >,
  asOfDateUtc: string,
): Readonly<{
  company: PartialDateMonthSpan | null;
  currentRole: PartialDateMonthSpan | null;
}> | null {
  const asOf = Object.freeze({ precision: "day" as const, value: asOfDateUtc });
  if (partialDateDayBounds(asOf) === null) return null;
  const anchor = [...snapshot.currentEmployment]
    .sort((left, right) => left.ordinal - right.ordinal)
    .map((record) => ({ record, start: presentPartialDate(record.startDate) }))
    .find((candidate) => candidate.start !== null);
  if (anchor === undefined || anchor.start === null)
    return Object.freeze({ company: null, currentRole: null });
  const currentRole = partialDateMonthSpan(anchor.start, asOf);
  const companyName = presentText(anchor.record.companyName);
  if (companyName === null)
    return Object.freeze({ company: null, currentRole });

  const employments: readonly EmploymentForEvaluation[] = [
    ...snapshot.currentEmployment,
    ...snapshot.pastEmployment,
  ];
  const sameCompany = employments
    .filter(
      (record) =>
        record !== anchor.record &&
        presentText(record.companyName) === companyName,
    )
    .flatMap((record) => {
      const start = presentPartialDate(record.startDate);
      const bounds = start === null ? null : partialDateDayBounds(start);
      return start === null || bounds === null
        ? []
        : [{ bounds, record, start }];
    })
    .sort(
      (left, right) =>
        compareDays(right.bounds.earliest, left.bounds.earliest) ||
        (left.record.scope === right.record.scope
          ? 0
          : left.record.scope === "current"
            ? -1
            : 1) ||
        left.record.ordinal - right.record.ordinal,
    );
  let chainStart = anchor.start;
  for (const candidate of sameCompany) {
    const chainBounds = partialDateDayBounds(chainStart)!;
    if (compareDays(candidate.bounds.earliest, chainBounds.earliest) >= 0)
      continue;
    const end = presentPartialDate(candidate.record.endDate);
    if (
      end !== null &&
      wholeMonthsBetweenDays(
        partialDateDayBounds(end)!.latest,
        chainBounds.earliest,
      ) > companyTenureGapMonthsMaximum
    )
      break;
    chainStart = candidate.start;
  }
  return Object.freeze({
    company: partialDateMonthSpan(chainStart, asOf),
    currentRole,
  });
}

function derivedEvidenceField(
  fieldId: string,
  span: PartialDateMonthSpan | null,
): SourcingEvaluationEvidenceField {
  return Object.freeze({
    availability: span === null ? ("absent" as const) : ("present" as const),
    fieldId,
    inputTruncated: false,
    sourceTruncated: false,
    valueJson:
      span === null
        ? null
        : canonicalStrategyJson({
            maximumMonths: span.maximumMonths,
            minimumMonths: span.minimumMonths,
          }),
  });
}

type ProjectedProfessionalEvidence = Readonly<{
  fields: readonly SourcingEvaluationEvidenceField[];
  omittedCurrentEmploymentOrdinals: readonly number[];
  omittedEducationOrdinals: readonly number[];
  omittedPastEmploymentOrdinals: readonly number[];
}>;

function projectProfessionalEvidence(
  snapshot: SourcingProfessionalSnapshotForEvaluation,
  derivedFields: readonly SourcingEvaluationEvidenceField[],
): ProjectedProfessionalEvidence | null {
  const fields: SourcingEvaluationEvidenceField[] = [];
  const snapshotRecord = snapshot as Readonly<Record<string, unknown>>;
  const version2 = snapshot.schemaVersion === 2;
  if (
    !collectRecordEvidence(
      snapshotRecord,
      version2 ? topLevelEvidenceKeysV2 : topLevelEvidenceKeys,
      fields,
    ) ||
    !collectRecordEvidence(snapshot.location, locationEvidenceKeys, fields) ||
    (version2 &&
      snapshot.devPlatform !== undefined &&
      !collectRecordEvidence(snapshotRecord, ["devPlatform"], fields))
  )
    return null;
  fields.push(...derivedFields);

  const orderedCurrent = [...snapshot.currentEmployment].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const orderedPast = [...snapshot.pastEmployment].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const orderedEducation = [...snapshot.education].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const employmentKeys = version2
    ? employmentEvidenceKeysV2
    : employmentEvidenceKeys;
  let currentCount = Math.min(orderedCurrent.length, currentEmploymentMaximum);
  let pastCount = Math.min(orderedPast.length, pastEmploymentMaximum);
  let educationCount = Math.min(orderedEducation.length, educationMaximum);
  const projectedFieldCount = () =>
    fields.length +
    (currentCount + pastCount) * employmentKeys.length +
    educationCount * educationEvidenceKeys.length;
  // The reviewed input contract caps the number of evidence fields. Whole
  // records leave in the order field values do under the byte bound:
  // education, then the oldest past role, then the oldest current role. Their
  // ordinals stay explicit as omissions, so the model never sees a partial
  // record and can never cite a field the input does not carry.
  while (
    projectedFieldCount() > sourcingEvaluationProfessionalEvidenceMaximum
  ) {
    if (educationCount > 0) educationCount -= 1;
    else if (pastCount > 0) pastCount -= 1;
    else if (currentCount > 0) currentCount -= 1;
    else return null;
  }
  const retainedCurrent = orderedCurrent.slice(0, currentCount);
  const retainedPast = orderedPast.slice(0, pastCount);
  const retainedEducation = orderedEducation.slice(0, educationCount);
  for (const record of [...retainedCurrent, ...retainedPast]) {
    if (!collectRecordEvidence(record, employmentKeys, fields)) return null;
  }
  for (const record of retainedEducation) {
    if (!collectRecordEvidence(record, educationEvidenceKeys, fields))
      return null;
  }
  const ids = fields.map((field) => field.fieldId);
  if (new Set(ids).size !== ids.length) return null;
  return Object.freeze({
    fields: Object.freeze(fields),
    omittedCurrentEmploymentOrdinals: Object.freeze(
      orderedCurrent.slice(currentCount).map((record) => record.ordinal),
    ),
    omittedEducationOrdinals: Object.freeze(
      orderedEducation.slice(educationCount).map((record) => record.ordinal),
    ),
    omittedPastEmploymentOrdinals: Object.freeze(
      orderedPast.slice(pastCount).map((record) => record.ordinal),
    ),
  });
}

function validSnapshotShape(
  snapshot: SourcingProfessionalSnapshotForEvaluation,
  allowedVersions: readonly (1 | 2)[],
): boolean {
  return (
    isRecord(snapshot) &&
    allowedVersions.includes(snapshot.schemaVersion) &&
    isRecord(snapshot.location) &&
    Array.isArray(snapshot.currentEmployment) &&
    Array.isArray(snapshot.pastEmployment) &&
    Array.isArray(snapshot.education) &&
    validOrdinals(snapshot.currentEmployment) &&
    validOrdinals(snapshot.pastEmployment) &&
    validOrdinals(snapshot.education) &&
    !snapshot.currentEmployment.some((record) => record.scope !== "current") &&
    !snapshot.pastEmployment.some((record) => record.scope !== "past")
  );
}

/** Null for malformed overhead; `too_large` when prompt and manifest leave no room. */
function envelopeBounds(overhead: SourcingEvaluationEnvelopeOverhead):
  | Readonly<{
      completeEnvelopeOverhead: number;
      inputUtf8ByteMaximum: number;
    }>
  | "too_large"
  | null {
  if (
    !Number.isSafeInteger(overhead.promptUtf8ByteCount) ||
    overhead.promptUtf8ByteCount < 1 ||
    !Number.isSafeInteger(overhead.manifestUtf8ByteCount) ||
    overhead.manifestUtf8ByteCount < 0
  )
    return null;
  if (
    overhead.promptUtf8ByteCount + overhead.manifestUtf8ByteCount >=
    sourcingEvaluationInputMaximumUtf8Bytes
  )
    return "too_large";
  const completeEnvelopeOverhead =
    overhead.promptUtf8ByteCount + overhead.manifestUtf8ByteCount;
  return Object.freeze({
    completeEnvelopeOverhead,
    inputUtf8ByteMaximum:
      sourcingEvaluationInputMaximumUtf8Bytes - completeEnvelopeOverhead,
  });
}

function truncationFor(
  projected: ProjectedProfessionalEvidence,
  overhead: SourcingEvaluationEnvelopeOverhead,
  inputUtf8ByteMaximum: number,
): SourcingEvaluationTruncation {
  return Object.freeze({
    completeEnvelopeMaximumUtf8Bytes: sourcingEvaluationInputMaximumUtf8Bytes,
    inputUtf8ByteMaximum,
    omittedCurrentEmploymentOrdinals:
      projected.omittedCurrentEmploymentOrdinals,
    omittedEducationOrdinals: projected.omittedEducationOrdinals,
    omittedPastEmploymentOrdinals: projected.omittedPastEmploymentOrdinals,
    reservedManifestUtf8Bytes: overhead.manifestUtf8ByteCount,
    reservedPromptUtf8Bytes: overhead.promptUtf8ByteCount,
  });
}

/**
 * Build the provider-neutral, professional-only scoring envelope. Personal
 * names, profile/photo URLs, provider IDs and employment/education logos are
 * deliberately unreachable from this projection.
 */
export function buildSourcingEvaluationInput(
  snapshot: SourcingProfessionalSnapshotForEvaluation,
  criteria: StrategyCriteriaV1,
  overhead: SourcingEvaluationEnvelopeOverhead,
): BuildSourcingEvaluationInputResult<SourcingEvaluationInputV1> {
  const rubric = scoreableCriteria(criteria);
  if (rubric === null) return invalid("sourcing_scoring_rubric_invalid");
  const bounds = envelopeBounds(overhead);
  if (bounds === null) return invalid("sourcing_scoring_input_invalid");
  if (bounds === "too_large")
    return invalid("sourcing_scoring_input_too_large");
  if (!validSnapshotShape(snapshot, [1]))
    return invalid("sourcing_scoring_input_invalid");
  const projected = projectProfessionalEvidence(snapshot, []);
  if (projected === null) return invalid("sourcing_scoring_input_invalid");

  const input: SourcingEvaluationInputV1 = Object.freeze({
    criteria: rubric,
    professionalEvidence: projected.fields,
    schemaVersion: sourcingEvaluationSchemaVersion,
    truncation: truncationFor(projected, overhead, bounds.inputUtf8ByteMaximum),
  });
  const measured = omitFieldValues(
    input,
    projected.fields,
    bounds.inputUtf8ByteMaximum,
    bounds.completeEnvelopeOverhead,
  );
  return measured === null
    ? invalid("sourcing_scoring_input_too_large")
    : Object.freeze({ ok: true as const, value: measured });
}

/**
 * Policy v2 envelope: every scoreable criterion carries the Run-pinned evidence
 * kinds and whether it is resolvable on this snapshot's scope, and the evidence
 * gains tenure spans derived at the Run's frozen as-of date.
 */
export function buildSourcingEvaluationInputV2(
  snapshot: SourcingProfessionalSnapshotForEvaluation,
  criteria: StrategyCriteriaV1,
  criterionEvidence: readonly SourcingCriterionEvidenceScope[],
  overhead: SourcingEvaluationEnvelopeOverhead,
  context: Readonly<{
    asOfDateUtc: string;
    /** A ranked route's relevance tier; absent for every other result. */
    retrieval?: SourcingEvaluationRetrievalContext;
  }>,
): BuildSourcingEvaluationInputResult<SourcingEvaluationInputV2> {
  const rubric = scoreableCriteria(criteria);
  if (rubric === null) return invalid("sourcing_scoring_rubric_invalid");
  if (
    context.retrieval !== undefined &&
    (!isRecord(context.retrieval) ||
      !(
        context.retrieval.fit === null ||
        context.retrieval.fit === "strong" ||
        context.retrieval.fit === "possible" ||
        context.retrieval.fit === "weak"
      ))
  )
    return invalid("sourcing_scoring_input_invalid");
  const scopes = new Map<string, SourcingCriterionEvidenceScope>();
  for (const scope of criterionEvidence) {
    if (
      !isRecord(scope) ||
      scopes.has(scope.criterionId) ||
      !isStrategyCriterionEvidenceKinds(scope.evidenceKinds) ||
      typeof scope.resolvableOnThisScope !== "boolean"
    )
      return invalid("sourcing_scoring_rubric_invalid");
    scopes.set(scope.criterionId, scope);
  }
  if (
    scopes.size !== rubric.length ||
    rubric.some((criterion) => !scopes.has(criterion.id))
  )
    return invalid("sourcing_scoring_rubric_invalid");
  const bounds = envelopeBounds(overhead);
  if (bounds === null) return invalid("sourcing_scoring_input_invalid");
  if (bounds === "too_large")
    return invalid("sourcing_scoring_input_too_large");
  if (!validSnapshotShape(snapshot, [1, 2]))
    return invalid("sourcing_scoring_input_invalid");
  const tenure = deriveSourcingTenureMonthSpans(snapshot, context.asOfDateUtc);
  if (tenure === null) return invalid("sourcing_scoring_input_invalid");
  const projected = projectProfessionalEvidence(snapshot, [
    derivedEvidenceField(
      sourcingDerivedTenureFieldIds.currentRole,
      tenure.currentRole,
    ),
    derivedEvidenceField(sourcingDerivedTenureFieldIds.company, tenure.company),
  ]);
  if (projected === null) return invalid("sourcing_scoring_input_invalid");

  const input: SourcingEvaluationInputV2 = Object.freeze({
    criteria: Object.freeze(
      rubric.map((criterion) => {
        const scope = scopes.get(criterion.id)!;
        return Object.freeze({
          ...criterion,
          evidenceKinds: Object.freeze([...scope.evidenceKinds]),
          resolvableOnThisScope: scope.resolvableOnThisScope,
        });
      }),
    ),
    professionalEvidence: projected.fields,
    ...(context.retrieval === undefined
      ? {}
      : { retrieval: Object.freeze({ fit: context.retrieval.fit }) }),
    schemaVersion: sourcingEvaluationInputSchemaVersionV2,
    truncation: truncationFor(projected, overhead, bounds.inputUtf8ByteMaximum),
  });
  const measured = omitFieldValues(
    input,
    projected.fields,
    bounds.inputUtf8ByteMaximum,
    bounds.completeEnvelopeOverhead,
  );
  return measured === null
    ? invalid("sourcing_scoring_input_too_large")
    : Object.freeze({ ok: true as const, value: measured });
}

function fractionUnits(value: number): bigint | null {
  if (!Number.isFinite(value) || value < 0 || value > 1) return null;
  const text = String(Object.is(value, -0) ? 0 : value);
  if (!/^(?:0(?:\.\d{1,4})?|1(?:\.0{1,4})?)$/u.test(text)) return null;
  const [whole = "0", fractional = ""] = text.split(".");
  return BigInt(whole) * fractionScale + BigInt(fractional.padEnd(4, "0"));
}

function fixedDecimal(units: bigint): string {
  const normalized = units < zero ? zero : units;
  const whole = normalized / scoreScale;
  const fractional = (normalized % scoreScale).toString().padStart(4, "0");
  return `${whole}.${fractional}`;
}

function roundedRatio(numerator: bigint, denominator: bigint): bigint {
  if (numerator <= zero) return zero;
  return (
    (numerator * scoreScale * BigInt(2) + denominator) /
    (denominator * BigInt(2))
  );
}

/**
 * Exactly one sentence terminal, at the end. A terminal may be followed by
 * closing quotation marks or brackets, so a sentence that ends by quoting an
 * evidence value ("… Engineer.") is still one sentence. The contract schema
 * and the database validation apply the same rule.
 */
export function isSingleSourcingSentence(value: string): boolean {
  const terminals = [...value.matchAll(/[.!?]["'”’)\]]*(?=\s|$)/gu)];
  const terminal = terminals[0];
  return (
    terminals.length === 1 &&
    terminal !== undefined &&
    terminal.index + terminal[0].length === value.length
  );
}

function oneSentence(value: string): boolean {
  return isCanonicalText(value, 1_000) && isSingleSourcingSentence(value);
}

function includesCanonical(value: string, exact: string): boolean {
  return value.toLocaleLowerCase().includes(exact.toLocaleLowerCase());
}

const genericReasonProperNouns = new Set([
  "candidate",
  "evidence",
  "insufficient",
  "limited",
  "manual",
  "profile",
  "review",
  "supported",
  "the",
  "this",
]);
const achievementClaimPatterns = [
  /\b(?:achieved|beat|exceeded|surpassed)\s+(?:annual\s+)?(?:goal|quota|target)\b/giu,
  /\b(?:award-winning|president's club|top performer)\b/giu,
  /\b(?:closed|founded|generated|grew|increased|launched|reduced)\b/giu,
  /\b\d+(?:\.\d+)?(?:%|x)\b/giu,
] as const;

function evidenceAtoms(valueJson: string): readonly string[] {
  let value: unknown;
  try {
    value = JSON.parse(valueJson);
  } catch {
    return [];
  }
  const atoms: string[] = [];
  const collect = (candidate: unknown): void => {
    if (typeof candidate === "string") {
      if (candidate.length > 0) atoms.push(candidate);
      return;
    }
    if (typeof candidate === "number" || typeof candidate === "boolean") {
      atoms.push(String(candidate));
      return;
    }
    if (Array.isArray(candidate)) {
      candidate.forEach(collect);
      return;
    }
    if (isRecord(candidate)) Object.values(candidate).forEach(collect);
  };
  collect(value);
  return atoms;
}

function reasonIncludesEvidenceAtom(
  reason: string,
  evidence: readonly SourcingEvaluationEvidenceField[],
): boolean {
  const lowerReason = reason.toLocaleLowerCase();
  return evidence.some((field) =>
    field.valueJson === null
      ? false
      : evidenceAtoms(field.valueJson).some((atom) => {
          const normalized = atom.toLocaleLowerCase();
          if (normalized.length <= 120) return lowerReason.includes(normalized);
          const words = normalized.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
          for (let index = 0; index + 2 < words.length; index += 1) {
            const fragment = words.slice(index, index + 3).join(" ");
            if (fragment.length >= 12 && lowerReason.includes(fragment))
              return true;
          }
          return false;
        }),
  );
}

function reasonHasUnsupportedProperNoun(
  reason: string,
  criteria: readonly SourcingEvaluationRubricCriterion[],
  evidence: readonly SourcingEvaluationEvidenceField[],
): boolean {
  const grounding = [
    ...criteria.flatMap((criterion) => [
      criterion.label,
      criterion.description,
    ]),
    ...evidence.flatMap((field) => [
      field.fieldId.replaceAll(/[._]/gu, " "),
      ...(field.valueJson === null ? [] : evidenceAtoms(field.valueJson)),
    ]),
  ]
    .join(" ")
    .toLocaleLowerCase();
  const properNouns = reason.match(/[\p{Lu}][\p{L}\p{N}&'-]{1,}/gu) ?? [];
  return properNouns.some((word) => {
    const normalized = word.toLocaleLowerCase();
    return (
      !genericReasonProperNouns.has(normalized) &&
      !grounding.includes(normalized)
    );
  });
}

function reasonHasUnsupportedAchievement(
  reason: string,
  criteria: readonly SourcingEvaluationRubricCriterion[],
  evidence: readonly SourcingEvaluationEvidenceField[],
): boolean {
  const grounding = [
    ...criteria.flatMap((criterion) => [
      criterion.label,
      criterion.description,
    ]),
    ...evidence.flatMap((field) =>
      field.valueJson === null ? [] : evidenceAtoms(field.valueJson),
    ),
  ]
    .join(" ")
    .toLocaleLowerCase();
  return achievementClaimPatterns.some((pattern) =>
    [...reason.matchAll(pattern)].some((match) => {
      const claimWords =
        match[0].toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ??
        [];
      return claimWords.some((word) => !grounding.includes(word));
    }),
  );
}

/** Map an exact four-decimal database score to the immutable V1 tier. */
export function tierForSourcingScore(score: string): 1 | 2 | 3 | null {
  const match = /^(?:0|[1-9]\d?|100)\.(\d{4})$/u.exec(score);
  if (match === null) return null;
  const [wholeText] = score.split(".");
  const units = BigInt(wholeText!) * scoreScale + BigInt(match[1]!);
  if (units > scoreMaximumScaled) return null;
  if (units >= BigInt(80) * scoreScale) return 1;
  if (units >= BigInt(50) * scoreScale) return 2;
  return 3;
}

/**
 * Policy v2 tier: the V1 score tier, capped by exact four-decimal evidence
 * coverage (Tier 1 needs at least 0.5000, Tier 2 at least 0.3500).
 */
export function tierForSourcingScoreV2(
  score: string,
  evidenceCoverage: string,
): 1 | 2 | 3 | null {
  const scoreTier = tierForSourcingScore(score);
  const coverage = /^(0\.\d{4}|1\.0000)$/u.exec(evidenceCoverage);
  if (scoreTier === null || coverage === null) return null;
  const coverageUnits = BigInt(evidenceCoverage.replace(".", ""));
  if (scoreTier === 1 && coverageUnits >= tier1CoverageFloorUnits) return 1;
  if (scoreTier <= 2 && coverageUnits >= tier2CoverageFloorUnits) return 2;
  return 3;
}

function validRubricCriterion(
  criterion: SourcingEvaluationRubricCriterion,
): boolean {
  return (
    criterionIdPattern.test(criterion.id) &&
    isCanonicalText(criterion.label, 120) &&
    isCanonicalText(criterion.description, 500) &&
    (criterion.effect === "positive" || criterion.effect === "penalty") &&
    (criterion.magnitude === 1 ||
      criterion.magnitude === 2 ||
      criterion.magnitude === 3) &&
    Number.isSafeInteger(criterion.ordinal) &&
    criterion.ordinal >= 0 &&
    criterion.ordinal <= 19
  );
}

/**
 * Resolve and score a strict model assessment against its exact pinned input.
 * No model-provided score or tier crosses this boundary. A v2 input excludes
 * criteria unresolvable on its evidence scope from the score denominator,
 * requires them to stay unknown and caps tiers by evidence coverage.
 */
export function evaluateSourcingAssessment(
  input: SourcingEvaluationInput,
  output: SourcingEvaluationModelOutput,
): SourcingScoringResult {
  const version2 =
    input.schemaVersion === sourcingEvaluationInputSchemaVersionV2;
  if (
    (input.schemaVersion !== sourcingEvaluationSchemaVersion && !version2) ||
    output.schemaVersion !== sourcingEvaluationSchemaVersion ||
    input.criteria.length < 1 ||
    input.criteria.length > 20 ||
    output.assessments.length !== input.criteria.length
  )
    return invalid("sourcing_scoring_criterion_mismatch");

  const inputCriterionIds = new Set<string>();
  const resolvableById = new Map<string, boolean>();
  const relocationCriterionIds = new Set<string>();
  let positiveCriterionCount = 0;
  for (const criterion of input.criteria) {
    if (!validRubricCriterion(criterion) || inputCriterionIds.has(criterion.id))
      return invalid("sourcing_scoring_rubric_invalid");
    if (version2) {
      const scoped = criterion as SourcingEvaluationRubricCriterionV2;
      if (
        !isStrategyCriterionEvidenceKinds(scoped.evidenceKinds) ||
        typeof scoped.resolvableOnThisScope !== "boolean"
      )
        return invalid("sourcing_scoring_rubric_invalid");
      resolvableById.set(criterion.id, scoped.resolvableOnThisScope);
      if (scoped.evidenceKinds.includes("relocation"))
        relocationCriterionIds.add(criterion.id);
    }
    inputCriterionIds.add(criterion.id);
    if (criterion.effect === "positive") positiveCriterionCount += 1;
  }
  if (positiveCriterionCount === 0)
    return invalid("sourcing_scoring_rubric_invalid");
  if (
    !Number.isSafeInteger(input.truncation.inputUtf8ByteMaximum) ||
    !Number.isSafeInteger(input.truncation.reservedManifestUtf8Bytes) ||
    !Number.isSafeInteger(input.truncation.reservedPromptUtf8Bytes) ||
    input.truncation.completeEnvelopeMaximumUtf8Bytes !==
      sourcingEvaluationInputMaximumUtf8Bytes ||
    input.truncation.inputUtf8ByteMaximum +
      input.truncation.reservedManifestUtf8Bytes +
      input.truncation.reservedPromptUtf8Bytes !==
      sourcingEvaluationInputMaximumUtf8Bytes ||
    utf8ByteCount(canonicalStrategyJson(input)) >
      input.truncation.inputUtf8ByteMaximum
  )
    return invalid("sourcing_scoring_input_invalid");

  const evidenceById = new Map<string, SourcingEvaluationEvidenceField>();
  for (const field of input.professionalEvidence) {
    if (
      !sourceFieldIdPattern.test(field.fieldId) ||
      evidenceById.has(field.fieldId) ||
      (field.availability !== "present" && field.valueJson !== null) ||
      (field.availability !== "present" &&
        (field.inputTruncated || field.sourceTruncated)) ||
      (field.availability === "present" &&
        field.valueJson === null &&
        !field.inputTruncated)
    )
      return invalid("sourcing_scoring_input_invalid");
    evidenceById.set(field.fieldId, field);
  }

  const assessmentById = new Map<string, SourcingCriterionAssessment>();
  for (const assessment of output.assessments) {
    if (assessmentById.has(assessment.criterionId))
      return invalid("sourcing_scoring_criterion_mismatch");
    assessmentById.set(assessment.criterionId, assessment);
  }

  let denominator = zero;
  let unresolvableWeight = zero;
  let positiveNumerator = zero;
  let penaltyUnits = zero;
  let knownPositiveWeight = zero;
  let unknownPositiveCount = 0;
  const accepted: AcceptedSourcingCriterionAssessment[] = [];

  for (const criterion of input.criteria) {
    const assessment = assessmentById.get(criterion.id);
    if (
      assessment === undefined ||
      assessment.effect !== criterion.effect ||
      assessment.magnitude !== criterion.magnitude ||
      !oneSentence(assessment.explanation)
    )
      return invalid("sourcing_scoring_criterion_mismatch");
    const resolvable = !version2 || resolvableById.get(criterion.id) === true;
    if (!resolvable && assessment.outcome !== "unknown")
      return invalid("sourcing_scoring_unresolvable_criterion_resolved");
    // Search location can confirm a boundary but cannot refute a relocation
    // or remote alternative, so such a positive criterion is never missed.
    if (
      criterion.effect === "positive" &&
      relocationCriterionIds.has(criterion.id) &&
      assessment.outcome === "missed"
    )
      return invalid("sourcing_scoring_unresolvable_criterion_resolved");
    const fulfillment = fractionUnits(assessment.fulfillment);
    const severity = fractionUnits(assessment.severity);
    if (fulfillment === null || severity === null)
      return invalid("sourcing_scoring_fraction_invalid");
    if (
      (criterion.effect === "positive" && severity !== zero) ||
      (criterion.effect === "penalty" && fulfillment !== zero) ||
      (assessment.outcome === "matched" &&
        (criterion.effect === "positive"
          ? fulfillment === zero
          : severity === zero)) ||
      (assessment.outcome !== "matched" &&
        (fulfillment !== zero || severity !== zero))
    )
      return invalid("sourcing_scoring_fraction_invalid");

    if (
      assessment.outcome === "not_applicable" &&
      assessment.evidence.length !== 0
    )
      return invalid("sourcing_scoring_evidence_claim_invalid");
    if (
      assessment.outcome !== "not_applicable" &&
      assessment.evidence.length === 0
    )
      return invalid("sourcing_scoring_evidence_claim_invalid");
    const localEvidenceIds = new Set<string>();
    const resolved: SourcingEvaluationEvidenceField[] = [];
    for (const reference of assessment.evidence) {
      if (localEvidenceIds.has(reference.fieldId))
        return invalid("sourcing_scoring_duplicate_evidence");
      localEvidenceIds.add(reference.fieldId);
      const field = evidenceById.get(reference.fieldId);
      if (field === undefined)
        return invalid("sourcing_scoring_evidence_reference_invalid");
      if (assessment.outcome === "matched") {
        if (
          field.availability !== "present" ||
          field.valueJson === null ||
          field.valueJson === "null" ||
          field.valueJson === "[]" ||
          reference.valueJson !== field.valueJson
        )
          return invalid("sourcing_scoring_evidence_claim_invalid");
      } else if (assessment.outcome === "missed") {
        if (
          field.availability !== "present" ||
          field.valueJson === "null" ||
          field.sourceTruncated ||
          field.inputTruncated ||
          reference.valueJson !== field.valueJson
        )
          return invalid("sourcing_scoring_evidence_claim_invalid");
      } else if (assessment.outcome === "unknown") {
        // Unknown contributes nothing to fit, so it may cite any supplied
        // field, including present evidence that does not settle the
        // criterion (an enriched summary silent on it). A cited value must
        // still be the exact supplied value.
        if (
          reference.valueJson !== null &&
          reference.valueJson !== field.valueJson
        )
          return invalid("sourcing_scoring_evidence_claim_invalid");
      }
      resolved.push(field);
    }

    const weight = BigInt(criterion.magnitude);
    if (criterion.effect === "positive") {
      if (resolvable) denominator += weight;
      else unresolvableWeight += weight;
      positiveNumerator += BigInt(100) * weight * fulfillment;
      if (assessment.outcome === "unknown") unknownPositiveCount += 1;
      else knownPositiveWeight += weight;
    } else {
      const maximum =
        criterion.magnitude === 1
          ? BigInt(10)
          : criterion.magnitude === 2
            ? BigInt(25)
            : BigInt(50);
      penaltyUnits += maximum * severity;
    }
    accepted.push(
      Object.freeze({
        criterionId: criterion.id,
        effect: criterion.effect,
        evidence: Object.freeze(resolved),
        explanation: assessment.explanation,
        fulfillment: fixedDecimal(fulfillment),
        magnitude: criterion.magnitude,
        outcome: assessment.outcome,
        severity: fixedDecimal(severity),
      }),
    );
  }

  if (denominator === zero && !version2)
    return invalid("sourcing_scoring_rubric_invalid");
  let scoreUnits = zero;
  if (denominator !== zero) {
    const signedNumerator = positiveNumerator - denominator * penaltyUnits;
    const unclampedScore =
      signedNumerator <= zero
        ? zero
        : roundedRatio(signedNumerator, denominator * fractionScale);
    scoreUnits =
      unclampedScore > scoreMaximumScaled ? scoreMaximumScaled : unclampedScore;
  }
  const score = fixedDecimal(scoreUnits);
  const evidenceCoverageUnits = roundedRatio(
    knownPositiveWeight,
    denominator + unresolvableWeight,
  );
  const evidenceCoverage = fixedDecimal(evidenceCoverageUnits);
  const scoreTier = tierForSourcingScore(score);
  const tier = version2
    ? tierForSourcingScoreV2(score, evidenceCoverage)
    : scoreTier;
  if (tier === null || scoreTier === null)
    return invalid("sourcing_scoring_fraction_invalid");

  const reasonCriterionIds = new Set(output.reason.criterionIds);
  const reasonEvidenceIds = new Set(
    output.reason.evidence.map((reference) => reference.fieldId),
  );
  if (
    !oneSentence(output.reason.text) ||
    reasonCriterionIds.size === 0 ||
    reasonCriterionIds.size !== output.reason.criterionIds.length ||
    reasonEvidenceIds.size !== output.reason.evidence.length
  )
    return invalid("sourcing_scoring_reason_invalid");
  for (const criterionId of reasonCriterionIds) {
    if (!assessmentById.has(criterionId))
      return invalid("sourcing_scoring_reason_invalid");
  }
  const reasonAssessments = accepted.filter((assessment) =>
    reasonCriterionIds.has(assessment.criterionId),
  );
  const resolvedReasonEvidence: SourcingEvaluationEvidenceField[] = [];
  for (const reference of output.reason.evidence) {
    const field = evidenceById.get(reference.fieldId);
    const assessmentCitesExactReference = output.reason.criterionIds.some(
      (criterionId) =>
        assessmentById
          .get(criterionId)
          ?.evidence.some(
            (assessmentReference) =>
              assessmentReference.fieldId === reference.fieldId &&
              assessmentReference.valueJson === reference.valueJson,
          ) === true,
    );
    if (field === undefined || !assessmentCitesExactReference)
      return invalid("sourcing_scoring_reason_invalid");
    resolvedReasonEvidence.push(
      Object.freeze({ ...field, valueJson: reference.valueJson }),
    );
  }
  if (
    !reasonAssessments.some((assessment) => {
      const criterion = input.criteria.find(
        (candidate) => candidate.id === assessment.criterionId,
      );
      return (
        criterion !== undefined &&
        includesCanonical(output.reason.text, criterion.label)
      );
    })
  )
    return invalid("sourcing_scoring_reason_invalid");
  const citedSupportedFinding = reasonAssessments.some(
    (assessment) =>
      assessment.outcome === "matched" || assessment.outcome === "missed",
  );
  if (citedSupportedFinding && reasonEvidenceIds.size === 0)
    return invalid("sourcing_scoring_reason_invalid");
  if (
    citedSupportedFinding &&
    !reasonIncludesEvidenceAtom(output.reason.text, resolvedReasonEvidence)
  )
    return invalid("sourcing_scoring_reason_invalid");
  const rubricCriteria: readonly SourcingEvaluationRubricCriterion[] =
    input.criteria;
  if (
    reasonHasUnsupportedProperNoun(
      output.reason.text,
      rubricCriteria.filter((criterion) =>
        reasonCriterionIds.has(criterion.id),
      ),
      resolvedReasonEvidence,
    )
  )
    return invalid("sourcing_scoring_reason_invalid");
  if (
    reasonHasUnsupportedAchievement(
      output.reason.text,
      rubricCriteria.filter((criterion) =>
        reasonCriterionIds.has(criterion.id),
      ),
      resolvedReasonEvidence,
    )
  )
    return invalid("sourcing_scoring_reason_invalid");
  if (
    unknownPositiveCount > 0 &&
    !/(?:insufficient|limited) evidence|manual review/iu.test(
      output.reason.text,
    )
  )
    return invalid("sourcing_scoring_reason_invalid");

  const common = {
    assessments: Object.freeze(accepted),
    evidenceCoverage,
    limitedEvidence: unknownPositiveCount > 0,
    manualReviewRequired: unknownPositiveCount === positiveCriterionCount,
    reason: output.reason.text,
    score,
    thresholdsVersion: sourcingThresholdsVersion,
    tier,
  };
  return Object.freeze({
    ok: true as const,
    value: version2
      ? Object.freeze({
          ...common,
          needsEnrichedEvidence: denominator === zero || tier > scoreTier,
          scoringPolicyVersion: sourcingScoringPolicyVersionV2,
          unresolvableWeight: Number(unresolvableWeight),
        })
      : Object.freeze({
          ...common,
          scoringPolicyVersion: sourcingScoringPolicyVersion,
        }),
  });
}
