import { z } from "zod";

import {
  companyIdSchema,
  countSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const roleSummaryMissingItems = [
  "salaryBand",
  "hiringManager",
  "jobDescription",
  "schedulingLink",
] as const;

const cycleNumberSchema = z.number().int().min(1);

/** Why sourcing stopped on its own. A code the renderer maps to copy. */
export const roleSummaryPauseSchema = z.discriminatedUnion("reason", [
  z.object({
    reason: z.literal("queue_full"),
    count: countSchema,
    limit: countSchema,
  }),
  z.object({ reason: z.literal("monthly_cap_reached"), date: textSchema }),
  z.object({ reason: z.literal("low_approval"), cycles: cycleNumberSchema }),
  z.object({ reason: z.literal("targets_exhausted") }),
  z.object({ reason: z.literal("role_inactive") }),
  z.object({ reason: z.literal("role_brain_not_approved") }),
]);

const sourcingSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }),
  z.object({ state: z.literal("paused"), pause: roleSummaryPauseSchema }),
]);

/** What happens next for a role that is in the sourcing flow. */
const nextSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("cycleReviewed"),
    cycle: cycleNumberSchema,
    percent: z.number().min(0).max(100),
  }),
  z.object({ kind: z.literal("checkBrief") }),
  z.object({ kind: z.literal("addCompanies") }),
  z.object({ kind: z.literal("approveTemplate") }),
]);

const sharedShape = {
  title: textSchema,
  companyName: textSchema,
};

const liveShape = {
  ...sharedShape,
  roleId: roleIdSchema,
  companyId: companyIdSchema,
  cycle: z.object({
    number: cycleNumberSchema,
    state: z.enum(["reviewing", "completed"]),
  }),
  counts: z.object({
    awaitingReview: countSchema,
    contacted: countSchema,
    replied: countSchema,
    withClient: countSchema,
  }),
  approvedThisWeek: countSchema,
  weeklyTarget: z.number().int().min(1),
  sourcing: sourcingSchema,
  next: nextSchema,
};

function repliedWithinContacted({
  counts,
}: Readonly<{ counts: { contacted: number; replied: number } }>): boolean {
  return counts.replied <= counts.contacted;
}

const activeSchema = z
  .object({ status: z.literal("active"), ...liveShape })
  .refine(repliedWithinContacted, {
    message: "replied cannot exceed contacted",
    path: ["counts", "replied"],
  });

const pausedSchema = z
  .object({ status: z.literal("paused"), ...liveShape })
  .refine(repliedWithinContacted, {
    message: "replied cannot exceed contacted",
    path: ["counts", "replied"],
  })
  .refine(({ sourcing }) => sourcing.state === "paused", {
    message: "a paused role has paused sourcing",
    path: ["sourcing"],
  });

const draftSchema = z.object({
  status: z.literal("draft"),
  ...sharedShape,
  companyId: companyIdSchema.nullable(),
  setup: z.enum(["roleBrainBuilding", "awaitingJobDescription"]),
  missing: z.array(z.enum(roleSummaryMissingItems)).min(1),
});

/**
 * A role's status at a glance. `status` is the role's own state. For a live
 * role `sourcing.state` is separate, because an active role can have its
 * sourcing paused. A draft has no cycle, counts or approvals.
 */
export const roleSummarySchema = z.discriminatedUnion("status", [
  activeSchema,
  pausedSchema,
  draftSchema,
]);

export type RoleSummaryData = z.infer<typeof roleSummarySchema>;
export type RoleSummaryLiveData = Extract<
  RoleSummaryData,
  { status: "active" | "paused" }
>;
export type RoleSummaryDraftData = Extract<
  RoleSummaryData,
  { status: "draft" }
>;
export type RoleSummaryPause = z.infer<typeof roleSummaryPauseSchema>;

export const roleSummarySkeleton: V2ChatSkeletonShape = "card";
