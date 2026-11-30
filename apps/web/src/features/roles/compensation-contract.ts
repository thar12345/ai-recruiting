import {
  candidateCompensationSchema,
  compensationBudgetSchema,
} from "@provena/contracts";
import { z } from "zod";

export const candidateCompensationViewSchema = z.strictObject({
  status: z.enum(["pending", "estimated", "unavailable"]),
  estimate: candidateCompensationSchema.nullable(),
  estimatedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type CandidateCompensationView = z.infer<
  typeof candidateCompensationViewSchema
>;
export const sourcingCompensationBudgetSchema = z.strictObject({
  budgets: z.array(compensationBudgetSchema).max(2),
  source: z.enum([
    "role_brain",
    "role_clarification",
    "search_override",
    "unresolved",
    "disabled",
  ]),
});
export type SourcingCompensationBudgetView = z.infer<
  typeof sourcingCompensationBudgetSchema
>;
