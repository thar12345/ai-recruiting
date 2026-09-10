import { parseReviewedIanaTimeZone } from "@provena/domain";
import { z } from "zod";

import { sourcingRunPolicyV1 } from "./sourcing.ts";
import { strategyCrustdataMappingContractIdV2 } from "./strategy.ts";

export const sourcingRunRequestSchemaVersion = 1 as const;

const checksumSchema = z.string().regex(/^[0-9a-f]{64}$/u);
const lockVersionSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const reviewedIanaTimeZoneSchema = z.string().transform((value, ctx) => {
  const parsed = parseReviewedIanaTimeZone(value);
  if (parsed === null) {
    ctx.addIssue({
      code: "custom",
      message: "Expected an exact reviewed IANA time-zone identifier.",
    });
    return z.NEVER;
  }
  return parsed;
});

/** Exact browser-visible identities; no executable provider material belongs here. */
export const exactSourcingStrategyIdentitySchema = z
  .object({
    approvalId: z.uuid(),
    companyBrainVersionId: z.uuid(),
    companyId: z.uuid(),
    contentChecksum: checksumSchema,
    criteriaSchemaVersion: z.literal(1),
    filtersSchemaVersion: z.literal(2),
    groundingChecksum: checksumSchema,
    mappingContractId: z.literal(strategyCrustdataMappingContractIdV2),
    roleBrainVersionId: z.uuid(),
    strategyId: z.uuid(),
    strategyRootLockVersion: lockVersionSchema,
    strategyVersionId: z.uuid(),
  })
  .strict();

export const activateRoleForSourcingRequestSchema = z
  .object({
    correlationId: z.uuid(),
    expectedRoleLockVersion: lockVersionSchema,
    expectedStrategy: exactSourcingStrategyIdentitySchema,
    idempotencyKey: z.uuid(),
    reviewedTimeZone: reviewedIanaTimeZoneSchema,
    roleId: z.uuid(),
  })
  .strict();

export const startSourcingRunRequestSchema = z
  .object({
    correlationId: z.uuid(),
    expectedRoleLockVersion: lockVersionSchema,
    expectedStrategy: exactSourcingStrategyIdentitySchema,
    idempotencyKey: z.uuid(),
    requestedBatchSize: z
      .number()
      .int()
      .min(sourcingRunPolicyV1.requestedBatchSize.minimum)
      .max(sourcingRunPolicyV1.requestedBatchSize.maximum),
    roleId: z.uuid(),
    strategyFeedbackReviewId: z.uuid().nullable(),
  })
  .strict();

export const sourcingRunStatuses = Object.freeze([
  "queued",
  "running",
  "evaluating",
  "partially_completed",
  "completed",
  "failed",
  "cancelled",
] as const);

export const sourcingRunStatusSchema = z.enum(sourcingRunStatuses);

export type ExactSourcingStrategyIdentity = z.output<
  typeof exactSourcingStrategyIdentitySchema
>;
export type ActivateRoleForSourcingRequest = z.output<
  typeof activateRoleForSourcingRequestSchema
>;
export type StartSourcingRunRequest = z.output<
  typeof startSourcingRunRequestSchema
>;
export type SourcingRunStatus = z.output<typeof sourcingRunStatusSchema>;
