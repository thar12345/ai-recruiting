import {
  strategyExpansionSourceKinds,
  strategyExpansionWarningCodes,
} from "@provena/domain";
import { z } from "zod";

import {
  strategyContentV2Schema,
  strategyContentV3Schema,
} from "./strategy.ts";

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
// An expansion's after-state carries the same Filters contract as its base.
const expansionContentSchema = z.union([
  strategyContentV2Schema,
  strategyContentV3Schema,
]);

export const strategyExpansionProviderOutputSchema = z
  .object({
    afterState: expansionContentSchema,
    changedBlocks: z
      .array(z.enum(["filters", "criteria"]))
      .max(2)
      .refine((values) => values.length === new Set(values).size),
    reason: canonicalReason,
    schemaVersion: z.literal(1),
    sourceReferences: z
      .array(
        z
          .object({
            sourceKey: z.string().min(1).max(200),
            sourceKind: z.enum(strategyExpansionSourceKinds),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    warnings: z
      .array(
        z
          .object({
            code: z.enum(strategyExpansionWarningCodes),
            message: z.string().min(1).max(500),
            requiresAcknowledgement: z.boolean(),
          })
          .strict(),
      )
      .max(10),
  })
  .strict();

export type StrategyExpansionProviderOutput = z.output<
  typeof strategyExpansionProviderOutputSchema
>;
export const strategyExpansionProviderOutputJsonSchema = z.toJSONSchema(
  strategyExpansionProviderOutputSchema,
);

const strategyExpansionRetrySchema = z
  .object({
    aiRunId: z.uuid(),
    generation: z.literal(1),
    proposalId: z.uuid(),
    reservationMilliUsd: z.number().int().positive().max(304),
  })
  .strict();

export const requestStrategyExpansionSchema = z
  .object({
    retry: strategyExpansionRetrySchema.optional(),
    baseStrategyVersionId: z.uuid(),
    completionRevisionId: z.uuid(),
    correlationId: z.uuid(),
    countsChecksum: checksum,
    idempotencyKey: z.uuid(),
    roleId: z.uuid(),
    sourcingRunId: z.uuid(),
    strategyRootLockVersion: z.number().int().nonnegative(),
  })
  .strict();

export type RequestStrategyExpansion = z.output<
  typeof requestStrategyExpansionSchema
>;

export const confirmStrategyExpansionSchema = z
  .object({
    afterState: expansionContentSchema,
    baseStrategyVersionId: z.uuid(),
    completionRevisionId: z.uuid(),
    correlationId: z.uuid(),
    countsChecksum: checksum,
    idempotencyKey: z.uuid(),
    memberReason: canonicalReason,
    proposalChecksum: checksum,
    proposalId: z.uuid(),
    roleId: z.uuid(),
    strategyRootLockVersion: z.number().int().nonnegative(),
    warningAcknowledged: z.boolean(),
  })
  .strict();

export type ConfirmStrategyExpansion = z.output<
  typeof confirmStrategyExpansionSchema
>;

export const rejectStrategyExpansionSchema = z
  .object({
    correlationId: z.uuid(),
    idempotencyKey: z.uuid(),
    memberReason: canonicalReason,
    proposalChecksum: checksum,
    proposalId: z.uuid(),
    roleId: z.uuid(),
  })
  .strict();

export type RejectStrategyExpansion = z.output<
  typeof rejectStrategyExpansionSchema
>;

export const strategyExpansionProposalViewSchema = z
  .object({
    retry: strategyExpansionRetrySchema.nullable().optional(),
    afterState: expansionContentSchema.nullable(),
    baseState: expansionContentSchema.nullable(),
    baseStrategyVersionId: z.uuid(),
    changedBlocks: z.array(z.enum(["filters", "criteria"])).max(2),
    completionRevisionId: z.uuid(),
    countsChecksum: checksum,
    createdAt: z.string().datetime({ offset: true }),
    explanation: z.string().min(1),
    firmConstraintWarning: z.boolean(),
    outcome: z.enum([
      "evidence_limited",
      "generation_failed",
      "no_change",
      "proposed_change",
    ]),
    proposalChecksum: checksum.nullable(),
    proposalId: z.uuid(),
    qualifiedCount: z.number().int().nonnegative(),
    resultStrategyVersionId: z.uuid().nullable(),
    status: z.enum([
      "generating",
      "pending",
      "confirmed",
      "edited",
      "rejected",
      "stale",
      "no_change",
      "failed",
      "evidence_limited",
    ]),
    warnings: z.array(
      z
        .object({
          code: z.enum(strategyExpansionWarningCodes),
          message: z.string().min(1).max(500),
          requiresAcknowledgement: z.boolean(),
        })
        .strict(),
    ),
  })
  .strict()
  .superRefine((proposal, context) => {
    if (
      proposal.afterState !== null &&
      proposal.baseState !== null &&
      proposal.afterState.filters.schemaVersion !==
        proposal.baseState.filters.schemaVersion
    ) {
      context.addIssue({
        code: "custom",
        message: "An expansion after-state keeps its base Filters version.",
        path: ["afterState"],
      });
    }
  });

export const strategyExpansionWorkspaceSchema = z
  .object({
    currentStrategyVersionId: z.uuid().nullable(),
    eligible: z.boolean(),
    latestCompletion: z
      .object({
        completionRevisionId: z.uuid(),
        countsChecksum: checksum,
        medianEvidenceCoverage: z.number().min(0).max(1).nullable(),
        qualifiedCount: z.number().int().nonnegative(),
        sourcingRunId: z.uuid(),
      })
      .strict()
      .nullable(),
    reason: z.enum([
      "completion_stale",
      "coverage_below_minimum",
      "enough_qualified_candidates",
      "import_run",
      "no_completed_run",
      "no_eligible_signal",
      "ready",
      "run_not_successful",
      "scoring_incomplete",
      "strategy_not_ready",
    ]),
    schemaVersion: z.literal(1),
    strategyRootLockVersion: z.number().int().nonnegative().nullable(),
    proposals: z.array(strategyExpansionProposalViewSchema).max(20),
  })
  .strict();

export type StrategyExpansionWorkspace = z.output<
  typeof strategyExpansionWorkspaceSchema
>;
