import { z } from "zod";
import { compensationBudgetSchema } from "./compensation.ts";

export const sourcingCompensationPolicySchema = z
  .strictObject({
    budgets: z.array(compensationBudgetSchema).max(2),
    source: z.enum([
      "role_brain",
      "role_clarification",
      "search_override",
      "unresolved",
      "disabled",
    ]),
    roleBrainVersionId: z.uuid().nullable(),
  })
  .superRefine((policy, context) => {
    if (
      new Set(policy.budgets.map((budget) => budget.basis)).size !==
      policy.budgets.length
    ) {
      context.addIssue({
        code: "custom",
        message: "Each pay basis can have one budget.",
      });
    }
    if (
      (policy.source === "unresolved" || policy.source === "disabled") &&
      policy.budgets.length !== 0
    ) {
      context.addIssue({
        code: "custom",
        message: "An unresolved or disabled policy has no budgets.",
      });
    }
    if (
      (policy.source === "role_brain" ||
        policy.source === "role_clarification" ||
        policy.source === "search_override") &&
      policy.budgets.length === 0
    ) {
      context.addIssue({
        code: "custom",
        message: "A resolved policy needs a budget.",
      });
    }
    if (
      (policy.source === "role_brain" ||
        policy.source === "role_clarification") &&
      policy.roleBrainVersionId === null
    ) {
      context.addIssue({
        code: "custom",
        message: "A role default needs its approved version.",
      });
    }
  });
export type SourcingCompensationPolicy = z.infer<
  typeof sourcingCompensationPolicySchema
>;
