import { z } from "zod";

import { sourcingRunStatusSchema } from "./sourcing-run.ts";

export const sourcingSurfaceSchemaVersion = 1 as const;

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

const nullableCanonicalText = (maximum: number) =>
  canonicalText(maximum).nullable();

export const sourcingSurfaceEligibilities = Object.freeze([
  "eligible",
  "suppressed",
  "recent_contact",
  "duplicate",
  "error",
] as const);

export const sourcingSurfaceEligibilitySchema = z.enum(
  sourcingSurfaceEligibilities,
);

export const sourcingSurfaceExclusionReasons = Object.freeze([
  "company_suppressed",
  "recent_contact_other_role",
  "existing_candidacy",
  "identity_conflict",
] as const);

export const sourcingSurfaceExclusionReasonSchema = z.enum(
  sourcingSurfaceExclusionReasons,
);

export const sourcingSurfaceReviewDispositions = Object.freeze([
  "pending",
  "approved",
  "rejected",
  "skipped",
  "not_reviewable",
] as const);

export const sourcingSurfaceReviewDispositionSchema = z.enum(
  sourcingSurfaceReviewDispositions,
);

export const sourcingSurfaceCurrentReviewabilities = Object.freeze([
  "reviewable",
  "suppressed",
  "not_reviewable",
] as const);

export const sourcingSurfaceCurrentReviewabilitySchema = z.enum(
  sourcingSurfaceCurrentReviewabilities,
);

export const sourcingSurfaceCurrentSuppressionSchema = z
  .object({ suppressionId: z.uuid() })
  .strict()
  .nullable();

export const sourcingSurfaceRecentContactSchema = z
  .object({
    channel: z.enum(["email", "linkedin"]),
    checkedAt: z.iso.datetime({ offset: true }),
    contactSafetyCheckId: z.uuid(),
    expectedStateToken: z.string().regex(/^[0-9a-f]{64}$/u),
    messageId: z.uuid(),
    otherRoleId: z.uuid(),
    sentAt: z.iso.datetime({ offset: true }),
    windowDays: z.literal(90),
  })
  .strict();

export const sourcingSurfaceIdentityConflictSchema = z
  .object({
    displayName: nullableCanonicalText(500),
    id: z.uuid(),
    providerOrdinal: z.number().int().min(0).max(499),
  })
  .strict();

export const sourcingSurfaceResultSchema = z
  .object({
    candidacyId: z.uuid().nullable(),
    currentReviewability: sourcingSurfaceCurrentReviewabilitySchema,
    currentSuppression: sourcingSurfaceCurrentSuppressionSchema,
    display: z
      .object({
        currentCompanyName: nullableCanonicalText(500),
        currentTitle: nullableCanonicalText(500),
        fullName: canonicalText(500),
        headline: nullableCanonicalText(1_000),
        location: nullableCanonicalText(500),
      })
      .strict(),
    eligibility: sourcingSurfaceEligibilitySchema,
    evaluationWorkItemId: z.uuid().nullable(),
    exclusionReason: sourcingSurfaceExclusionReasonSchema.nullable(),
    id: z.uuid(),
    personId: z.uuid(),
    profileSnapshotId: z.uuid(),
    providerRank: z.number().int().positive().max(500).nullable(),
    recentContact: sourcingSurfaceRecentContactSchema.nullable(),
    reviewDisposition: sourcingSurfaceReviewDispositionSchema,
  })
  .strict()
  .superRefine((result, context) => {
    const eligible = result.eligibility === "eligible";
    if (eligible !== (result.candidacyId !== null)) {
      context.addIssue({
        code: "custom",
        message:
          "Eligibility must agree with Candidacy and exclusion evidence.",
        path: ["eligibility"],
      });
    }
    if (eligible !== (result.reviewDisposition !== "not_reviewable")) {
      context.addIssue({
        code: "custom",
        message: "Excluded results must remain not reviewable.",
        path: ["reviewDisposition"],
      });
    }
    if (eligible !== (result.exclusionReason === null)) {
      context.addIssue({
        code: "custom",
        message: "Eligible results cannot retain an exclusion reason.",
        path: ["exclusionReason"],
      });
    }
    if (eligible !== (result.evaluationWorkItemId !== null)) {
      context.addIssue({
        code: "custom",
        message: "Only eligible results can own evaluation work.",
        path: ["evaluationWorkItemId"],
      });
    }
    if (
      result.currentSuppression !== null &&
      result.currentReviewability === "reviewable"
    ) {
      context.addIssue({
        code: "custom",
        message: "A currently suppressed result cannot be reviewable.",
        path: ["currentReviewability"],
      });
    }
    if (
      result.eligibility === "recent_contact" &&
      result.recentContact === null
    ) {
      context.addIssue({
        code: "custom",
        message: "A recent-contact exclusion requires exact message evidence.",
        path: ["recentContact"],
      });
    }
    if (
      (result.currentReviewability === "suppressed") !==
      (result.currentSuppression !== null)
    ) {
      context.addIssue({
        code: "custom",
        message: "Current suppression and reviewability must agree.",
        path: ["currentSuppression"],
      });
    }
  });

export const sourcingSurfaceSnapshotSchema = z
  .object({
    companyId: z.uuid(),
    identityConflicts: z.array(sourcingSurfaceIdentityConflictSchema).max(500),
    results: z.array(sourcingSurfaceResultSchema).max(500),
    roleId: z.uuid(),
    run: z
      .object({
        id: z.uuid(),
        isLatest: z.boolean(),
        runNumber: z.number().int().positive(),
        source: z.enum([
          "crust_search",
          "candidate_csv",
          "linkedin_url_import",
        ]),
        status: sourcingRunStatusSchema,
      })
      .strict(),
    schemaVersion: z.literal(sourcingSurfaceSchemaVersion),
  })
  .strict()
  .superRefine((snapshot, context) => {
    if (snapshot.identityConflicts.length + snapshot.results.length > 500) {
      context.addIssue({
        code: "custom",
        message:
          "A surface snapshot cannot exceed the bounded provider result set.",
        path: ["identityConflicts"],
      });
    }
    if (
      new Set(snapshot.identityConflicts.map((conflict) => conflict.id))
        .size !== snapshot.identityConflicts.length
    ) {
      context.addIssue({
        code: "custom",
        message:
          "A surface snapshot cannot contain duplicate identity conflicts.",
        path: ["identityConflicts"],
      });
    }
    if (
      new Set(snapshot.results.map((result) => result.id)).size !==
      snapshot.results.length
    ) {
      context.addIssue({
        code: "custom",
        message: "A surface snapshot cannot contain duplicate results.",
        path: ["results"],
      });
    }
  });

export const loadSourcingSurfaceSnapshotRequestSchema = z
  .object({
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

export const confirmRecentContactOverrideRequestSchema = z
  .object({
    companyId: z.uuid(),
    contactSafetyCheckId: z.uuid(),
    expectedStateToken: z.string().regex(/^[0-9a-f]{64}$/u),
    idempotencyKey: z.uuid(),
    personId: z.uuid(),
    reason: canonicalText(2_000),
    recentMessageId: z.uuid(),
    resultId: z.uuid(),
    roleId: z.uuid(),
    runId: z.uuid(),
  })
  .strict();

export type ConfirmRecentContactOverrideRequest = z.output<
  typeof confirmRecentContactOverrideRequestSchema
>;
export type LoadSourcingSurfaceSnapshotRequest = z.output<
  typeof loadSourcingSurfaceSnapshotRequestSchema
>;
export type SourcingSurfaceCurrentReviewability = z.output<
  typeof sourcingSurfaceCurrentReviewabilitySchema
>;
export type SourcingSurfaceCurrentSuppression = z.output<
  typeof sourcingSurfaceCurrentSuppressionSchema
>;
export type SourcingSurfaceEligibility = z.output<
  typeof sourcingSurfaceEligibilitySchema
>;
export type SourcingSurfaceExclusionReason = z.output<
  typeof sourcingSurfaceExclusionReasonSchema
>;
export type SourcingSurfaceIdentityConflict = z.output<
  typeof sourcingSurfaceIdentityConflictSchema
>;
export type SourcingSurfaceResult = z.output<
  typeof sourcingSurfaceResultSchema
>;
export type SourcingSurfaceSnapshot = z.output<
  typeof sourcingSurfaceSnapshotSchema
>;
