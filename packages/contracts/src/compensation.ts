import {
  compensationBases,
  compensationConfidenceLevels,
} from "@provena/domain";
import { z } from "zod";

const maximumAnnualCompensation = 100_000_000;
const annualAmount = z.int().min(0).max(maximumAnnualCompensation);
const currency = z.string().regex(/^[A-Z]{3}$/u);

export const compensationRangeSchema = z
  .strictObject({ min: annualAmount, max: annualAmount })
  .refine((range) => range.min <= range.max, {
    message: "Minimum exceeds maximum.",
  });

export const compensationConfidenceSchema = z.union(
  compensationConfidenceLevels.map((value) => z.literal(value)),
);

const unavailable = z.strictObject({
  status: z.literal("unavailable"),
  reason: z.enum([
    "current_role_unknown",
    "insufficient_information",
    "currency_unknown",
    "component_unknown",
  ]),
});
const estimated = z.strictObject({
  status: z.literal("estimated"),
  range: compensationRangeSchema,
  confidence: compensationConfidenceSchema,
  confidenceReason: z.enum([
    "role_and_market_clear",
    "limited_history",
    "role_scope_unclear",
    "location_unknown",
    "component_assumptions",
  ]),
});
export const compensationComponentSchema = z.discriminatedUnion("status", [
  estimated,
  unavailable,
]);

export const candidateCompensationSchema = z
  .strictObject({
    schemaVersion: z.literal(1),
    currency,
    currentRole: z.strictObject({
      employer: z.string().trim().min(1).max(300),
      title: z.string().trim().min(1).max(300),
    }),
    base: compensationComponentSchema,
    bonus: compensationComponentSchema,
    equity: compensationComponentSchema,
    total: compensationComponentSchema,
  })
  .superRefine((estimate, context) => {
    if (estimate.total.status !== "estimated") return;
    const components = [estimate.base, estimate.bonus, estimate.equity];
    let min = 0;
    let max = 0;
    for (const component of components) {
      if (component.status !== "estimated") {
        context.addIssue({
          code: "custom",
          message: "A total requires every component to be supported.",
          path: ["total"],
        });
        return;
      }
      min += component.range.min;
      max += component.range.max;
      if (estimate.total.confidence > component.confidence) {
        context.addIssue({
          code: "custom",
          message: "Total confidence exceeds a component's confidence.",
          path: ["total", "confidence"],
        });
      }
    }
    if (estimate.total.range.min !== min || estimate.total.range.max !== max) {
      context.addIssue({
        code: "custom",
        message: "Total must equal the component intervals combined.",
        path: ["total", "range"],
      });
    }
  });
export type CandidateCompensation = z.infer<typeof candidateCompensationSchema>;

export const compensationBudgetSchema = z
  .strictObject({
    basis: z.enum(compensationBases),
    currency,
    period: z.literal("annual"),
    min: annualAmount.nullable(),
    max: annualAmount.nullable(),
  })
  .superRefine((budget, context) => {
    if (budget.min === null && budget.max === null) {
      context.addIssue({
        code: "custom",
        message: "Supply at least one bound.",
      });
    }
    if (budget.min !== null && budget.max !== null && budget.min > budget.max) {
      context.addIssue({ code: "custom", message: "Minimum exceeds maximum." });
    }
  });
export type CompensationBudgetInput = z.infer<typeof compensationBudgetSchema>;
