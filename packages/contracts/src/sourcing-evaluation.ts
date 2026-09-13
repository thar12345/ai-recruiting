import {
  canonicalStrategyJson,
  isStrategyCriterionEvidenceKinds,
  sourcingEvaluationInputMaximumUtf8Bytes,
  sourcingEvaluationInputSchemaVersionV2,
  sourcingEvaluationProfessionalEvidenceMaximum,
  sourcingEvaluationSchemaVersion,
  strategyCriterionEvidenceKinds,
  tierForSourcingScore,
  tierForSourcingScoreV2,
  type AcceptedSourcingCriterionAssessment,
  type SourcingEvaluationEvidenceField,
  type SourcingEvaluationInputV1,
  type SourcingEvaluationInputV2,
  type SourcingEvaluationModelOutput,
} from "@provena/domain";
import { z } from "zod";

const criterionIdSchema = z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u);
const sourceFieldIdSchema = z
  .string()
  .min(1)
  .max(160)
  .regex(
    /^(?:basic_profile|employment\.(?:current|past)\.\d{1,3}|education\.\d{1,2})\.[a-z][a-z0-9_]*$/u,
  );
const canonicalText = (maximum: number) =>
  z
    .string()
    .min(1)
    .max(maximum)
    .refine(
      (value) =>
        value === value.trim().normalize("NFC") &&
        !/[\p{Cc}\p{Cs}]/u.test(value),
      "Text must be trim-stable NFC without control or surrogate code points.",
    );
const oneSentenceSchema = canonicalText(1_000).refine((value) => {
  const terminals = [...value.matchAll(/[.!?](?=\s|$)/gu)];
  return terminals.length === 1 && terminals[0]?.index === value.length - 1;
}, "Expected exactly one complete sentence.");
const unitFractionSchema = z.number().min(0).max(1).multipleOf(0.0001);
const magnitudeSchema = z.union([z.literal(1), z.literal(2), z.literal(3)]);
const availabilitySchema = z.enum([
  "absent",
  "not_entitled",
  "not_requested",
  "present",
  "unsupported",
]);

const canonicalJsonTextSchema = z
  .string()
  .max(20_000)
  .refine((value) => {
    try {
      return canonicalStrategyJson(JSON.parse(value)) === value;
    } catch {
      return false;
    }
  }, "Evidence values must use canonical JSON.");

export const sourcingEvaluationEvidenceFieldSchema: z.ZodType<SourcingEvaluationEvidenceField> =
  z
    .object({
      availability: availabilitySchema,
      fieldId: sourceFieldIdSchema,
      inputTruncated: z.boolean(),
      sourceTruncated: z.boolean(),
      valueJson: canonicalJsonTextSchema.nullable(),
    })
    .strict()
    .superRefine((field, context) => {
      if (
        field.availability !== "present" &&
        (field.valueJson !== null ||
          field.inputTruncated ||
          field.sourceTruncated)
      )
        context.addIssue({
          code: "custom",
          message: "Unavailable evidence cannot carry a value or truncation.",
          path: ["valueJson"],
        });
      if (
        field.availability === "present" &&
        field.valueJson === null &&
        !field.inputTruncated
      )
        context.addIssue({
          code: "custom",
          message:
            "Present evidence is valueless only after explicit input truncation.",
          path: ["valueJson"],
        });
    });

export const sourcingEvaluationRubricCriterionSchema = z
  .object({
    description: canonicalText(500),
    effect: z.enum(["penalty", "positive"]),
    id: criterionIdSchema,
    label: canonicalText(120),
    magnitude: magnitudeSchema,
    ordinal: z.number().int().min(0).max(19),
  })
  .strict();

const evaluationTruncationSchema = z
  .object({
    completeEnvelopeMaximumUtf8Bytes: z.literal(
      sourcingEvaluationInputMaximumUtf8Bytes,
    ),
    inputUtf8ByteMaximum: z.number().int().min(1).max(63_999),
    omittedCurrentEmploymentOrdinals: z
      .array(z.number().int().min(0).max(999))
      .max(50),
    omittedEducationOrdinals: z.array(z.number().int().min(0).max(99)).max(50),
    omittedPastEmploymentOrdinals: z
      .array(z.number().int().min(0).max(999))
      .max(100),
    reservedManifestUtf8Bytes: z.number().int().min(0).max(63_998),
    reservedPromptUtf8Bytes: z.number().int().min(1).max(63_999),
  })
  .strict();

export const sourcingEvaluationRubricCriterionV2Schema = z
  .object({
    ...sourcingEvaluationRubricCriterionSchema.shape,
    evidenceKinds: z
      .array(z.enum(strategyCriterionEvidenceKinds))
      .refine(
        isStrategyCriterionEvidenceKinds,
        "Evidence kinds must be a sorted, unique, non-empty set.",
      ),
    resolvableOnThisScope: z.boolean(),
  })
  .strict();

export const sourcingEvaluationInputV2Schema: z.ZodType<SourcingEvaluationInputV2> =
  z
    .object({
      criteria: z
        .array(sourcingEvaluationRubricCriterionV2Schema)
        .min(1)
        .max(20),
      professionalEvidence: z
        .array(sourcingEvaluationEvidenceFieldSchema)
        .max(sourcingEvaluationProfessionalEvidenceMaximum),
      /** Ranked-route retrieval context; never professional evidence. */
      retrieval: z
        .object({ fit: z.enum(["strong", "possible", "weak"]).nullable() })
        .strict()
        .exactOptional(),
      schemaVersion: z.literal(sourcingEvaluationInputSchemaVersionV2),
      truncation: evaluationTruncationSchema,
    })
    .strict()
    .superRefine(refineEvaluationInput);

export const sourcingEvaluationInputSchema: z.ZodType<SourcingEvaluationInputV1> =
  z
    .object({
      criteria: z.array(sourcingEvaluationRubricCriterionSchema).min(1).max(20),
      professionalEvidence: z
        .array(sourcingEvaluationEvidenceFieldSchema)
        .max(sourcingEvaluationProfessionalEvidenceMaximum),
      schemaVersion: z.literal(sourcingEvaluationSchemaVersion),
      truncation: evaluationTruncationSchema,
    })
    .strict()
    .superRefine(refineEvaluationInput);

function refineEvaluationInput(
  input: Readonly<{
    criteria: readonly Readonly<{ effect: string; id: string }>[];
    professionalEvidence: readonly Readonly<{ fieldId: string }>[];
    truncation: z.output<typeof evaluationTruncationSchema>;
  }>,
  context: z.RefinementCtx,
): void {
  {
    const criterionIds = input.criteria.map((criterion) => criterion.id);
    if (new Set(criterionIds).size !== criterionIds.length)
      context.addIssue({
        code: "custom",
        message: "Rubric criterion IDs must be unique.",
        path: ["criteria"],
      });
    if (!input.criteria.some((criterion) => criterion.effect === "positive"))
      context.addIssue({
        code: "custom",
        message: "The scoring rubric requires a positive criterion.",
        path: ["criteria"],
      });
    const evidenceIds = input.professionalEvidence.map(
      (field) => field.fieldId,
    );
    if (new Set(evidenceIds).size !== evidenceIds.length)
      context.addIssue({
        code: "custom",
        message: "Professional evidence field IDs must be unique.",
        path: ["professionalEvidence"],
      });
    if (
      input.truncation.inputUtf8ByteMaximum +
        input.truncation.reservedManifestUtf8Bytes +
        input.truncation.reservedPromptUtf8Bytes !==
      sourcingEvaluationInputMaximumUtf8Bytes
    )
      context.addIssue({
        code: "custom",
        message:
          "Input and exact envelope overhead must consume the pinned ceiling.",
        path: ["truncation", "inputUtf8ByteMaximum"],
      });
    if (
      new TextEncoder().encode(canonicalStrategyJson(input)).length >
      input.truncation.inputUtf8ByteMaximum
    )
      context.addIssue({
        code: "custom",
        message: "The canonical evaluation input exceeds its UTF-8 ceiling.",
        path: [],
      });
  }
}

export const sourcingEvaluationEvidenceReferenceSchema = z
  .object({
    fieldId: sourceFieldIdSchema,
    valueJson: canonicalJsonTextSchema.nullable(),
  })
  .strict();

export const sourcingCriterionAssessmentSchema = z
  .object({
    criterionId: criterionIdSchema,
    effect: z.enum(["penalty", "positive"]),
    evidence: z
      .array(sourcingEvaluationEvidenceReferenceSchema)
      .max(20)
      .refine(
        (references) =>
          new Set(references.map((reference) => reference.fieldId)).size ===
          references.length,
        "Evidence field IDs must be unique per assessment.",
      ),
    explanation: oneSentenceSchema,
    fulfillment: unitFractionSchema,
    magnitude: magnitudeSchema,
    outcome: z.enum(["matched", "missed", "not_applicable", "unknown"]),
    severity: unitFractionSchema,
  })
  .strict()
  .superRefine((assessment, context) => {
    if (assessment.effect === "positive" && assessment.severity !== 0)
      context.addIssue({
        code: "custom",
        message: "Positive criteria cannot carry penalty severity.",
        path: ["severity"],
      });
    if (assessment.effect === "penalty" && assessment.fulfillment !== 0)
      context.addIssue({
        code: "custom",
        message: "Penalty criteria cannot carry positive fulfillment.",
        path: ["fulfillment"],
      });
    if (
      assessment.outcome === "matched" &&
      (assessment.effect === "positive"
        ? assessment.fulfillment === 0
        : assessment.severity === 0)
    )
      context.addIssue({
        code: "custom",
        message: "A match requires a non-zero effect-sized fraction.",
        path: [assessment.effect === "positive" ? "fulfillment" : "severity"],
      });
    if (
      assessment.outcome !== "matched" &&
      (assessment.fulfillment !== 0 || assessment.severity !== 0)
    )
      context.addIssue({
        code: "custom",
        message: "Only a supported match can contribute or deduct score.",
        path: ["outcome"],
      });
    if (
      assessment.outcome === "not_applicable" &&
      assessment.evidence.length !== 0
    )
      context.addIssue({
        code: "custom",
        message: "Not-applicable rationale must not invent evidence.",
        path: ["evidence"],
      });
    if (
      assessment.outcome !== "not_applicable" &&
      assessment.evidence.length === 0
    )
      context.addIssue({
        code: "custom",
        message: "Known and unknown findings must cite snapshot availability.",
        path: ["evidence"],
      });
  });

export const sourcingEvaluationReasonSchema = z
  .object({
    criterionIds: z
      .array(criterionIdSchema)
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: "Reason criterion IDs must be unique.",
      }),
    evidence: z
      .array(sourcingEvaluationEvidenceReferenceSchema)
      .max(20)
      .refine(
        (references) =>
          new Set(references.map((reference) => reference.fieldId)).size ===
          references.length,
        {
          message: "Reason evidence field IDs must be unique.",
        },
      ),
    text: oneSentenceSchema,
  })
  .strict();

export const sourcingEvaluationModelOutputSchema: z.ZodType<SourcingEvaluationModelOutput> =
  z
    .object({
      assessments: z
        .array(sourcingCriterionAssessmentSchema)
        .min(1)
        .max(20)
        .refine(
          (assessments) =>
            new Set(assessments.map((assessment) => assessment.criterionId))
              .size === assessments.length,
          "Every criterion ID must occur once.",
        ),
      reason: sourcingEvaluationReasonSchema,
      schemaVersion: z.literal(sourcingEvaluationSchemaVersion),
    })
    .strict();

export const sourcingEvaluationScoreSchema = z
  .string()
  .regex(/^(?:0|[1-9]\d?|100)\.\d{4}$/u)
  .refine((value) => Number(value) <= 100);

export const sourcingAcceptedCriterionAssessmentSchema: z.ZodType<AcceptedSourcingCriterionAssessment> =
  z
    .object({
      criterionId: criterionIdSchema,
      effect: z.enum(["penalty", "positive"]),
      evidence: z.array(sourcingEvaluationEvidenceFieldSchema).max(20),
      explanation: oneSentenceSchema,
      fulfillment: z.string().regex(/^(?:0|1)\.\d{4}$/u),
      magnitude: magnitudeSchema,
      outcome: z.enum(["matched", "missed", "not_applicable", "unknown"]),
      severity: z.string().regex(/^(?:0|1)\.\d{4}$/u),
    })
    .strict()
    .superRefine((assessment, context) => {
      if (assessment.effect === "positive" && assessment.severity !== "0.0000")
        context.addIssue({
          code: "custom",
          message: "Positive criteria cannot carry penalty severity.",
          path: ["severity"],
        });
      if (
        assessment.effect === "penalty" &&
        assessment.fulfillment !== "0.0000"
      )
        context.addIssue({
          code: "custom",
          message: "Penalty criteria cannot carry positive fulfillment.",
          path: ["fulfillment"],
        });
      const effectFraction =
        assessment.effect === "positive"
          ? assessment.fulfillment
          : assessment.severity;
      if ((assessment.outcome === "matched") !== (effectFraction !== "0.0000"))
        context.addIssue({
          code: "custom",
          message: "Only a supported match can have a non-zero effect.",
          path: ["outcome"],
        });
      if (
        (assessment.outcome === "not_applicable") !==
        (assessment.evidence.length === 0)
      )
        context.addIssue({
          code: "custom",
          message: "Only not-applicable rationale can omit evidence.",
          path: ["evidence"],
        });
    });

function fixedRatio(numerator: bigint, denominator: bigint): string {
  const units =
    (numerator * BigInt(20_000) + denominator) / (denominator * BigInt(2));
  return `${units / BigInt(10_000)}.${(units % BigInt(10_000)).toString().padStart(4, "0")}`;
}

export const sourcingAcceptedEvaluationSchema = z
  .object({
    assessments: z
      .array(sourcingAcceptedCriterionAssessmentSchema)
      .min(1)
      .max(20),
    evidenceCoverage: z.string().regex(/^(?:0|1)\.\d{4}$/u),
    limitedEvidence: z.boolean(),
    manualReviewRequired: z.boolean(),
    reason: oneSentenceSchema,
    score: sourcingEvaluationScoreSchema,
    scoringPolicyVersion: z.literal(1),
    thresholdsVersion: z.literal(1),
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  })
  .strict()
  .superRefine((evaluation, context) => {
    const criterionIds = evaluation.assessments.map(
      (assessment) => assessment.criterionId,
    );
    if (new Set(criterionIds).size !== criterionIds.length)
      context.addIssue({
        code: "custom",
        message: "Accepted criterion IDs must be unique.",
        path: ["assessments"],
      });
    const positives = evaluation.assessments.filter(
      (assessment) => assessment.effect === "positive",
    );
    if (positives.length === 0) {
      context.addIssue({
        code: "custom",
        message: "An accepted evaluation requires a positive criterion.",
        path: ["assessments"],
      });
      return;
    }
    const unknownCount = positives.filter(
      (assessment) => assessment.outcome === "unknown",
    ).length;
    if (evaluation.limitedEvidence !== unknownCount > 0)
      context.addIssue({
        code: "custom",
        message: "Limited-evidence state must match positive unknowns.",
        path: ["limitedEvidence"],
      });
    if (evaluation.manualReviewRequired !== (unknownCount === positives.length))
      context.addIssue({
        code: "custom",
        message:
          "Manual review is required exactly when every positive is unknown.",
        path: ["manualReviewRequired"],
      });
    const denominator = positives.reduce(
      (sum, assessment) => sum + BigInt(assessment.magnitude),
      BigInt(0),
    );
    const knownWeight = positives.reduce(
      (sum, assessment) =>
        sum +
        (assessment.outcome === "unknown"
          ? BigInt(0)
          : BigInt(assessment.magnitude)),
      BigInt(0),
    );
    if (evaluation.evidenceCoverage !== fixedRatio(knownWeight, denominator))
      context.addIssue({
        code: "custom",
        message: "Evidence coverage must match the immutable weighted policy.",
        path: ["evidenceCoverage"],
      });
    const scoreUnits = BigInt(evaluation.score.replace(".", ""));
    const expectedTier =
      scoreUnits >= BigInt(800_000) ? 1 : scoreUnits >= BigInt(500_000) ? 2 : 3;
    if (evaluation.tier !== expectedTier)
      context.addIssue({
        code: "custom",
        message: "Tier must match the immutable score thresholds.",
        path: ["tier"],
      });
  });

/**
 * Policy v2 result. Unresolvable positives are unknown, so coverage keeps the
 * V1 known-over-all-positive formula while the tier is capped by coverage.
 */
export const sourcingAcceptedEvaluationV2Schema = z
  .object({
    assessments: z
      .array(sourcingAcceptedCriterionAssessmentSchema)
      .min(1)
      .max(20),
    evidenceCoverage: z.string().regex(/^(?:0|1)\.\d{4}$/u),
    limitedEvidence: z.boolean(),
    manualReviewRequired: z.boolean(),
    needsEnrichedEvidence: z.boolean(),
    reason: oneSentenceSchema,
    score: sourcingEvaluationScoreSchema,
    scoringPolicyVersion: z.literal(2),
    thresholdsVersion: z.literal(1),
    tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    unresolvableWeight: z.number().int().min(0).max(60),
  })
  .strict()
  .superRefine((evaluation, context) => {
    const positives = evaluation.assessments.filter(
      (assessment) => assessment.effect === "positive",
    );
    if (positives.length === 0) {
      context.addIssue({
        code: "custom",
        message: "An accepted evaluation requires a positive criterion.",
        path: ["assessments"],
      });
      return;
    }
    const unknownPositives = positives.filter(
      (assessment) => assessment.outcome === "unknown",
    );
    const totalWeight = positives.reduce(
      (sum, assessment) => sum + assessment.magnitude,
      0,
    );
    const unknownWeight = unknownPositives.reduce(
      (sum, assessment) => sum + assessment.magnitude,
      0,
    );
    if (
      evaluation.limitedEvidence !== unknownPositives.length > 0 ||
      evaluation.manualReviewRequired !==
        (unknownPositives.length === positives.length)
    )
      context.addIssue({
        code: "custom",
        message:
          "Limited-evidence and manual-review state must match unknowns.",
        path: ["limitedEvidence"],
      });
    if (evaluation.unresolvableWeight > unknownWeight)
      context.addIssue({
        code: "custom",
        message: "Unresolvable criteria must remain unknown.",
        path: ["unresolvableWeight"],
      });
    if (
      evaluation.evidenceCoverage !==
      fixedRatio(BigInt(totalWeight - unknownWeight), BigInt(totalWeight))
    )
      context.addIssue({
        code: "custom",
        message: "Evidence coverage must match the immutable weighted policy.",
        path: ["evidenceCoverage"],
      });
    const scoreTier = tierForSourcingScore(evaluation.score);
    const tier = tierForSourcingScoreV2(
      evaluation.score,
      evaluation.evidenceCoverage,
    );
    if (tier === null || scoreTier === null || evaluation.tier !== tier) {
      context.addIssue({
        code: "custom",
        message: "Tier must match the score thresholds and coverage floors.",
        path: ["tier"],
      });
      return;
    }
    if (
      evaluation.needsEnrichedEvidence !==
      (tier > scoreTier || evaluation.unresolvableWeight === totalWeight)
    )
      context.addIssue({
        code: "custom",
        message: "Enriched-evidence need must match the coverage cap.",
        path: ["needsEnrichedEvidence"],
      });
  });

/** Strict Structured Outputs schema; score and tier are intentionally absent. */
export const sourcingEvaluationModelOutputJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    assessments: {
      items: {
        additionalProperties: false,
        properties: {
          criterionId: {
            pattern: "^[a-z][a-z0-9_]{0,63}$",
            type: "string",
          },
          effect: { enum: ["penalty", "positive"], type: "string" },
          evidence: {
            items: {
              additionalProperties: false,
              properties: {
                fieldId: {
                  maxLength: 160,
                  minLength: 1,
                  pattern:
                    "^(?:basic_profile|employment\\.(?:current|past)\\.\\d{1,3}|education\\.\\d{1,2})\\.[a-z][a-z0-9_]*$",
                  type: "string",
                },
                valueJson: {
                  anyOf: [
                    { maxLength: 20_000, type: "string" },
                    { type: "null" },
                  ],
                },
              },
              required: ["fieldId", "valueJson"],
              type: "object",
            },
            maxItems: 20,
            type: "array",
          },
          explanation: { maxLength: 1_000, minLength: 1, type: "string" },
          fulfillment: {
            maximum: 1,
            minimum: 0,
            multipleOf: 0.0001,
            type: "number",
          },
          magnitude: { enum: [1, 2, 3], type: "integer" },
          outcome: {
            enum: ["matched", "missed", "not_applicable", "unknown"],
            type: "string",
          },
          severity: {
            maximum: 1,
            minimum: 0,
            multipleOf: 0.0001,
            type: "number",
          },
        },
        required: [
          "criterionId",
          "effect",
          "evidence",
          "explanation",
          "fulfillment",
          "magnitude",
          "outcome",
          "severity",
        ],
        type: "object",
      },
      maxItems: 20,
      minItems: 1,
      type: "array",
    },
    reason: {
      additionalProperties: false,
      properties: {
        criterionIds: {
          items: {
            pattern: "^[a-z][a-z0-9_]{0,63}$",
            type: "string",
          },
          maxItems: 20,
          minItems: 1,
          type: "array",
        },
        evidence: {
          items: {
            additionalProperties: false,
            properties: {
              fieldId: {
                maxLength: 160,
                minLength: 1,
                pattern:
                  "^(?:basic_profile|employment\\.(?:current|past)\\.\\d{1,3}|education\\.\\d{1,2})\\.[a-z][a-z0-9_]*$",
                type: "string",
              },
              valueJson: {
                anyOf: [
                  { maxLength: 20_000, type: "string" },
                  { type: "null" },
                ],
              },
            },
            required: ["fieldId", "valueJson"],
            type: "object",
          },
          maxItems: 20,
          type: "array",
        },
        text: { maxLength: 1_000, minLength: 1, type: "string" },
      },
      required: ["criterionIds", "evidence", "text"],
      type: "object",
    },
    schemaVersion: { const: sourcingEvaluationSchemaVersion, type: "integer" },
  },
  required: ["assessments", "reason", "schemaVersion"],
  type: "object",
} as const);

export type SourcingAcceptedEvaluation = z.output<
  typeof sourcingAcceptedEvaluationSchema
>;
export type SourcingCriterionAssessmentOutput = z.output<
  typeof sourcingCriterionAssessmentSchema
>;
