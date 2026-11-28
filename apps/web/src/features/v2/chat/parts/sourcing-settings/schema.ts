import { z } from "zod";

import {
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const scheduleSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("scheduled"),
    cycle: z.number().int().positive(),
    reviewedPercent: z.number().int().min(1).max(100),
  }),
  z.object({ status: z.literal("paused"), reason: textSchema }),
]);

export const sourcingSettingsSchema = z
  .object({
    roleId: roleIdSchema,
    /** Cycles are running. */
    enabled: z.boolean(),
    approvalsPerCycle: countSchema,
    weeklySpendCapUsd: countSchema,
    /** The "Next cycle" row: when the next cycle starts, or why none will. */
    schedule: scheduleSchema,
    /** The proposal Pause (when enabled) or Resume (when paused) opens. */
    proposalId: textSchema.optional(),
    /** What each Change button asks the chat; a missing prompt hides its button. */
    changePrompts: z
      .object({
        approvalsPerCycle: textSchema,
        weeklySpendCap: textSchema,
      })
      .optional(),
  })
  .superRefine((data, context) => {
    if (data.enabled !== (data.schedule.status === "scheduled")) {
      context.addIssue({
        code: "custom",
        message: "Cycles run exactly when the next cycle is scheduled.",
        path: ["schedule"],
      });
    }
  });

export type SourcingSettingsData = z.infer<typeof sourcingSettingsSchema>;

export const sourcingSettingsSkeleton: V2ChatSkeletonShape = "card";
