import {
  canonicalStrategyJson,
  type StrategyCriteriaV1,
  type StrategyCriterionMagnitudeV1,
} from "./strategy.ts";

export const sourcingEvaluationSchemaVersion = 1 as const;
export const sourcingScoringPolicyVersion = 1 as const;
export const sourcingThresholdsVersion = 1 as const;
export const sourcingEvaluationInputMaximumUtf8Bytes = 64_000 as const;
export const sourcingEvaluationInputTokenReservation = 64_000 as const;
export const sourcingEvaluationOutputTokenMaximum = 4_000 as const;

const fractionScale = BigInt(10_000);
const scoreScale = BigInt(10_000);
const zero = BigInt(0);
const scoreMaximumScaled = BigInt(100) * scoreScale;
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

export type SourcingEvaluationInput = Readonly<{
  criteria: readonly SourcingEvaluationRubricCriterion[];
  professionalEvidence: readonly SourcingEvaluationEvidenceField[];
  schemaVersion: typeof sourcingEvaluationSchemaVersion;
  truncation: Readonly<{
    completeEnvelopeMaximumUtf8Bytes: typeof sourcingEvaluationInputMaximumUtf8Bytes;
    inputUtf8ByteMaximum: number;
    omittedCurrentEmploymentOrdinals: readonly number[];
    omittedEducationOrdinals: readonly number[];
    omittedPastEmploymentOrdinals: readonly number[];
    reservedManifestUtf8Bytes: number;
    reservedPromptUtf8Bytes: number;
  }>;
}>;

export type SourcingEvaluationInputMeasurement = Readonly<{
  canonicalJson: string;
  canonicalUtf8ByteCount: number;
  completeEnvelopeUtf8ByteCount: number;
  input: SourcingEvaluationInput;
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

export type SourcingScoringResult =
  | Readonly<{
      ok: true;
      value: Readonly<{
        assessments: readonly AcceptedSourcingCriterionAssessment[];
        evidenceCoverage: string;
        limitedEvidence: boolean;
        manualReviewRequired: boolean;
        reason: string;
        score: string;
        scoringPolicyVersion: typeof sourcingScoringPolicyVersion;
        thresholdsVersion: typeof sourcingThresholdsVersion;
        tier: 1 | 2 | 3;
      }>;
    }>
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
  | "sourcing_scoring_rubric_invalid";

export type BuildSourcingEvaluationInputResult =
  | Readonly<{ ok: true; value: SourcingEvaluationInputMeasurement }>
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
  currentEmployment: readonly Readonly<
    Record<string, unknown> & { ordinal: number; scope: "current" }
  >[];
  education: readonly Readonly<Record<string, unknown> & { ordinal: number }>[];
  headline: SourcingSnapshotEvidenceValue;
  honors: SourcingSnapshotEvidenceValue;
  location: Readonly<Record<string, unknown>>;
  pastEmployment: readonly Readonly<
    Record<string, unknown> & { ordinal: number; scope: "past" }
  >[];
  profileSummary: SourcingSnapshotEvidenceValue;
  schemaVersion: 1;
  skills: SourcingSnapshotEvidenceValue;
}>;

const topLevelEvidenceKeys = [
  "headline",
  "profileSummary",
  "skills",
  "honors",
  "certifications",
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
  for (const [index, criterion] of criteria.items.entries()) {
    if (
      criterion.ordinal !== index ||
      !criterionIdPattern.test(criterion.id) ||
      ids.has(criterion.id) ||
      !isCanonicalText(criterion.label, 120) ||
      !isCanonicalText(criterion.description, 500)
    )
      return null;
    ids.add(criterion.id);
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

function omitFieldValues(
  input: SourcingEvaluationInput,
  fields: readonly SourcingEvaluationEvidenceField[],
  inputUtf8ByteMaximum: number,
  completeEnvelopeOverhead: number,
): SourcingEvaluationInputMeasurement | null {
  const mutable = fields.map((field) => ({ ...field }));
  const measure = (): SourcingEvaluationInputMeasurement => {
    const measuredInput: SourcingEvaluationInput = Object.freeze({
      ...input,
      professionalEvidence: Object.freeze(
        mutable.map((field) => Object.freeze({ ...field })),
      ),
    });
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

/**
 * Build the provider-neutral, professional-only scoring envelope. Personal
 * names, profile/photo URLs, provider IDs and employment/education logos are
 * deliberately unreachable from this projection.
 */
export function buildSourcingEvaluationInput(
  snapshot: SourcingProfessionalSnapshotForEvaluation,
  criteria: StrategyCriteriaV1,
  overhead: SourcingEvaluationEnvelopeOverhead,
): BuildSourcingEvaluationInputResult {
  const rubric = scoreableCriteria(criteria);
  if (rubric === null) return invalid("sourcing_scoring_rubric_invalid");
  if (
    !Number.isSafeInteger(overhead.promptUtf8ByteCount) ||
    overhead.promptUtf8ByteCount < 1 ||
    !Number.isSafeInteger(overhead.manifestUtf8ByteCount) ||
    overhead.manifestUtf8ByteCount < 0 ||
    overhead.promptUtf8ByteCount + overhead.manifestUtf8ByteCount >=
      sourcingEvaluationInputMaximumUtf8Bytes
  )
    return invalid("sourcing_scoring_input_invalid");
  const completeEnvelopeOverhead =
    overhead.promptUtf8ByteCount + overhead.manifestUtf8ByteCount;
  const inputUtf8ByteMaximum =
    sourcingEvaluationInputMaximumUtf8Bytes - completeEnvelopeOverhead;
  if (
    !isRecord(snapshot) ||
    snapshot.schemaVersion !== 1 ||
    !isRecord(snapshot.location) ||
    !Array.isArray(snapshot.currentEmployment) ||
    !Array.isArray(snapshot.pastEmployment) ||
    !Array.isArray(snapshot.education) ||
    !validOrdinals(snapshot.currentEmployment) ||
    !validOrdinals(snapshot.pastEmployment) ||
    !validOrdinals(snapshot.education) ||
    snapshot.currentEmployment.some((record) => record.scope !== "current") ||
    snapshot.pastEmployment.some((record) => record.scope !== "past")
  )
    return invalid("sourcing_scoring_input_invalid");

  const fields: SourcingEvaluationEvidenceField[] = [];
  const snapshotRecord = snapshot as Readonly<Record<string, unknown>>;
  if (
    !collectRecordEvidence(snapshotRecord, topLevelEvidenceKeys, fields) ||
    !collectRecordEvidence(snapshot.location, locationEvidenceKeys, fields)
  )
    return invalid("sourcing_scoring_input_invalid");

  const orderedCurrent = [...snapshot.currentEmployment].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const orderedPast = [...snapshot.pastEmployment].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const orderedEducation = [...snapshot.education].sort(
    (left, right) => left.ordinal - right.ordinal,
  );
  const retainedCurrent = orderedCurrent.slice(0, currentEmploymentMaximum);
  const retainedPast = orderedPast.slice(0, pastEmploymentMaximum);
  const retainedEducation = orderedEducation.slice(0, educationMaximum);
  for (const record of [...retainedCurrent, ...retainedPast]) {
    if (!collectRecordEvidence(record, employmentEvidenceKeys, fields))
      return invalid("sourcing_scoring_input_invalid");
  }
  for (const record of retainedEducation) {
    if (!collectRecordEvidence(record, educationEvidenceKeys, fields))
      return invalid("sourcing_scoring_input_invalid");
  }
  const ids = fields.map((field) => field.fieldId);
  if (new Set(ids).size !== ids.length)
    return invalid("sourcing_scoring_input_invalid");

  const input: SourcingEvaluationInput = Object.freeze({
    criteria: rubric,
    professionalEvidence: Object.freeze(fields),
    schemaVersion: sourcingEvaluationSchemaVersion,
    truncation: Object.freeze({
      completeEnvelopeMaximumUtf8Bytes: sourcingEvaluationInputMaximumUtf8Bytes,
      inputUtf8ByteMaximum,
      omittedCurrentEmploymentOrdinals: Object.freeze(
        orderedCurrent
          .slice(currentEmploymentMaximum)
          .map((record) => record.ordinal),
      ),
      omittedEducationOrdinals: Object.freeze(
        orderedEducation
          .slice(educationMaximum)
          .map((record) => record.ordinal),
      ),
      omittedPastEmploymentOrdinals: Object.freeze(
        orderedPast
          .slice(pastEmploymentMaximum)
          .map((record) => record.ordinal),
      ),
      reservedManifestUtf8Bytes: overhead.manifestUtf8ByteCount,
      reservedPromptUtf8Bytes: overhead.promptUtf8ByteCount,
    }),
  });
  const measured = omitFieldValues(
    input,
    fields,
    inputUtf8ByteMaximum,
    completeEnvelopeOverhead,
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

function oneSentence(value: string): boolean {
  if (!isCanonicalText(value, 1_000)) return false;
  const terminals = [...value.matchAll(/[.!?](?=\s|$)/gu)];
  return terminals.length === 1 && terminals[0]?.index === value.length - 1;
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
 * Resolve and score a strict model assessment against its exact pinned input.
 * No model-provided score or tier crosses this boundary.
 */
export function evaluateSourcingAssessment(
  input: SourcingEvaluationInput,
  output: SourcingEvaluationModelOutput,
): SourcingScoringResult {
  if (
    input.schemaVersion !== sourcingEvaluationSchemaVersion ||
    output.schemaVersion !== sourcingEvaluationSchemaVersion ||
    input.criteria.length < 1 ||
    input.criteria.length > 20 ||
    output.assessments.length !== input.criteria.length
  )
    return invalid("sourcing_scoring_criterion_mismatch");

  const inputCriterionIds = new Set<string>();
  let positiveCriterionCount = 0;
  for (const criterion of input.criteria) {
    if (
      !criterionIdPattern.test(criterion.id) ||
      inputCriterionIds.has(criterion.id) ||
      !isCanonicalText(criterion.label, 120) ||
      !isCanonicalText(criterion.description, 500) ||
      (criterion.effect !== "positive" && criterion.effect !== "penalty") ||
      (criterion.magnitude !== 1 &&
        criterion.magnitude !== 2 &&
        criterion.magnitude !== 3) ||
      !Number.isSafeInteger(criterion.ordinal) ||
      criterion.ordinal < 0 ||
      criterion.ordinal > 19
    )
      return invalid("sourcing_scoring_rubric_invalid");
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
        if (
          reference.valueJson !== null ||
          (field.availability === "present" &&
            !field.sourceTruncated &&
            !field.inputTruncated)
        )
          return invalid("sourcing_scoring_evidence_claim_invalid");
      }
      resolved.push(field);
    }

    const weight = BigInt(criterion.magnitude);
    if (criterion.effect === "positive") {
      denominator += weight;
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

  if (denominator === zero) return invalid("sourcing_scoring_rubric_invalid");
  const signedNumerator = positiveNumerator - denominator * penaltyUnits;
  const unclampedScore =
    signedNumerator <= zero
      ? zero
      : roundedRatio(signedNumerator, denominator * fractionScale);
  const scoreUnits =
    unclampedScore > scoreMaximumScaled ? scoreMaximumScaled : unclampedScore;
  const score = fixedDecimal(scoreUnits);
  const tier = tierForSourcingScore(score);
  if (tier === null) return invalid("sourcing_scoring_fraction_invalid");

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
  if (
    reasonHasUnsupportedProperNoun(
      output.reason.text,
      input.criteria.filter((criterion) =>
        reasonCriterionIds.has(criterion.id),
      ),
      resolvedReasonEvidence,
    )
  )
    return invalid("sourcing_scoring_reason_invalid");
  if (
    reasonHasUnsupportedAchievement(
      output.reason.text,
      input.criteria.filter((criterion) =>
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

  const evidenceCoverageUnits = roundedRatio(knownPositiveWeight, denominator);
  return Object.freeze({
    ok: true as const,
    value: Object.freeze({
      assessments: Object.freeze(accepted),
      evidenceCoverage: fixedDecimal(evidenceCoverageUnits),
      limitedEvidence: unknownPositiveCount > 0,
      manualReviewRequired:
        unknownPositiveCount ===
        input.criteria.filter((criterion) => criterion.effect === "positive")
          .length,
      reason: output.reason.text,
      score,
      scoringPolicyVersion: sourcingScoringPolicyVersion,
      thresholdsVersion: sourcingThresholdsVersion,
      tier,
    }),
  });
}
