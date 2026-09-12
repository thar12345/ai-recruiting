import { strategyFeedbackReviewWarningCodes } from "@provena/domain";
import { z } from "zod";

import {
  strategyContentV2Schema,
  strategyContentV3Schema,
} from "./strategy.ts";

const uuid = z.uuid();
const checksum = z.string().regex(/^[0-9a-f]{64}$/u);
const canonicalReason = z
  .string()
  .min(1)
  .max(500)
  .refine(
    (value) =>
      value === value.normalize("NFC").trim().replace(/\s+/gu, " ") &&
      !/[\p{Cc}\p{Cs}]/u.test(value),
  );
// A review's after-state carries the same Filters contract as its base.
const reviewedContentSchema = z.union([
  strategyContentV2Schema,
  strategyContentV3Schema,
]);

export const strategyFeedbackReviewWarningSchema = z
  .object({
    code: z.enum(strategyFeedbackReviewWarningCodes),
    message: canonicalReason,
    requiresAcknowledgement: z.boolean(),
  })
  .strict();

export const strategyFeedbackReviewProviderOutputSchema = z
  .object({
    afterState: reviewedContentSchema,
    changedBlocks: z
      .array(z.enum(["filters", "criteria"]))
      .max(2)
      .refine((values) => values.length === new Set(values).size),
    reason: canonicalReason,
    schemaVersion: z.literal(1),
    sourceFeedbackEventIds: z
      .array(uuid)
      .min(1)
      .max(50)
      .refine((values) => values.length === new Set(values).size),
    warnings: z.array(strategyFeedbackReviewWarningSchema).max(10),
  })
  .strict();

export const strategyFeedbackReviewProviderOutputJsonSchema = z.toJSONSchema(
  strategyFeedbackReviewProviderOutputSchema,
);

export type StrategyFeedbackReviewProviderOutput = z.output<
  typeof strategyFeedbackReviewProviderOutputSchema
>;

export const requestStrategyFeedbackReviewSchema = z
  .object({
    baseStrategyVersionId: uuid,
    completionRevisionId: uuid,
    correlationId: uuid,
    countsChecksum: checksum,
    idempotencyKey: uuid,
    roleId: uuid,
    sourcingRunId: uuid,
    strategyRootLockVersion: z.number().int().nonnegative(),
  })
  .strict();

export type RequestStrategyFeedbackReview = z.output<
  typeof requestStrategyFeedbackReviewSchema
>;

export const resolveStrategyFeedbackReviewSchema = z
  .object({
    baseStrategyVersionId: uuid,
    completionRevisionId: uuid,
    correlationId: uuid,
    countsChecksum: checksum,
    idempotencyKey: uuid,
    memberReason: canonicalReason,
    reviewChecksum: checksum,
    reviewId: uuid,
    roleId: uuid,
    strategyRootLockVersion: z.number().int().nonnegative(),
    warningAcknowledged: z.boolean(),
  })
  .strict();

export type ResolveStrategyFeedbackReview = z.output<
  typeof resolveStrategyFeedbackReviewSchema
>;

export const strategyFeedbackReviewInputViewSchema = z
  .object({
    feedbackEventId: uuid,
    kind: z.enum(["client_pass", "cpl_rejection", "strategy_edit"]),
    label: z.string().min(1).max(200),
    reason: z.string().min(1).max(2_000),
    sourceHref: z.string().url().nullable(),
  })
  .strict();

export type StrategyFeedbackReviewInputView = z.output<
  typeof strategyFeedbackReviewInputViewSchema
>;

export const strategyFeedbackReviewDiffLineSchema = z
  .object({
    after: z.string().nullable(),
    before: z.string().nullable(),
    kind: z.enum(["added", "changed", "removed", "unchanged"]),
    path: z.string().min(1).max(200),
    sourceFeedbackEventIds: z.array(uuid).max(50),
  })
  .strict();

export type StrategyFeedbackReviewDiffLine = z.output<
  typeof strategyFeedbackReviewDiffLineSchema
>;

export const strategyFeedbackReviewViewSchema = z
  .object({
    baseStrategyVersionId: uuid,
    completionRevisionId: uuid,
    countsChecksum: checksum,
    createdAt: z.string().datetime({ offset: true }),
    diffLines: z.array(strategyFeedbackReviewDiffLineSchema).max(2),
    failureCode: z.string().min(1).max(100).nullable(),
    inputCount: z.number().int().min(0).max(50),
    inputCutoff: z.string().datetime({ offset: true }),
    outcome: z.enum(["changed", "no_change"]),
    reviewChecksum: checksum,
    reviewId: uuid,
    sourceInputs: z.array(strategyFeedbackReviewInputViewSchema).max(50),
    status: z.enum([
      "accepted",
      "failed",
      "generating",
      "pending",
      "rejected",
      "stale",
    ]),
    warnings: z.array(strategyFeedbackReviewWarningSchema).max(10),
  })
  .strict();

export type StrategyFeedbackReviewView = z.output<
  typeof strategyFeedbackReviewViewSchema
>;

export const strategyFeedbackReviewWorkspaceSchema = z
  .object({
    currentStrategyVersionId: uuid.nullable(),
    latestCompletion: z
      .object({
        completionRevisionId: uuid,
        countsChecksum: checksum,
        sourcingRunId: uuid,
      })
      .strict()
      .nullable(),
    reason: z.enum([
      "accepted",
      "awaiting_completion",
      "base_not_approved",
      "first_run",
      "ready",
      "stale",
    ]),
    reviews: z.array(strategyFeedbackReviewViewSchema).max(20),
    schemaVersion: z.literal(1),
    strategyRootLockVersion: z.number().int().nonnegative().nullable(),
  })
  .strict();

export type StrategyFeedbackReviewWorkspace = z.output<
  typeof strategyFeedbackReviewWorkspaceSchema
>;
