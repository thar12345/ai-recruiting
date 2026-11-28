import { z } from "zod";

import {
  countSchema,
  epochMsSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const jobProgressStepStatuses = [
  "done",
  "inProgress",
  "pending",
  "failed",
] as const;

/** Only drives the wording of the "next ..." footer item. */
export const jobProgressJobs = [
  "refresh",
  "sourcingCycle",
  "enrichment",
] as const;

export const jobProgressMaxSteps = 8;
export const jobProgressMaxUpdates = 6;

const stepSchema = z.strictObject({
  label: textSchema.max(80),
  status: z.enum(jobProgressStepStatuses),
  note: textSchema.max(80).optional(),
});

const stepsSchema = z.array(stepSchema).min(1).max(jobProgressMaxSteps);

const runningFields = {
  status: z.literal("running"),
  steps: stepsSchema,
  startedMinutesAgo: countSchema,
  spendCents: countSchema,
};

const completedFields = {
  status: z.literal("completed"),
  steps: stepsSchema,
  /** Null means the job finished a moment ago, as a live frame does. */
  finishedAt: epochMsSchema.nullable(),
  nextRunAt: epochMsSchema.optional(),
  spendCents: countSchema.optional(),
};

const failedFields = {
  status: z.literal("failed"),
  steps: stepsSchema,
  reason: textSchema.max(160),
  chargedCents: countSchema,
};

type CheckedShape = Readonly<{
  status: "running" | "completed" | "failed";
  steps: readonly Readonly<{
    status: (typeof jobProgressStepStatuses)[number];
  }>[];
}>;

/** The steps and the status have to tell the same story. */
function checkSteps(frame: CheckedShape, ctx: z.RefinementCtx): void {
  const failed = frame.steps.some(({ status }) => status === "failed");
  const unfinished = frame.steps.some(({ status }) => status !== "done");
  const message =
    frame.status === "running" && failed
      ? "A running job has no failed step"
      : frame.status === "completed" && unfinished
        ? "A completed job has every step done"
        : frame.status === "failed" && !failed
          ? "A failed job has a failed step"
          : null;

  if (message !== null) {
    ctx.addIssue({ code: "custom", message, path: ["steps"] });
  }
}

/** One poll result: what the job looked like at that moment. */
const frameSchema = z
  .discriminatedUnion("status", [
    z.strictObject(runningFields),
    z.strictObject(completedFields),
    z.strictObject(failedFields),
  ])
  .superRefine(checkSteps);

export type JobProgressFrame = z.infer<typeof frameSchema>;

const baseFields = {
  job: z.enum(jobProgressJobs),
  title: textSchema.max(120),
};

export const jobProgressSchema = z
  .discriminatedUnion("status", [
    z.strictObject({
      ...baseFields,
      ...runningFields,
      /** Scripted poll frames, shown one every poll interval. */
      updates: z.array(frameSchema).max(jobProgressMaxUpdates).optional(),
    }),
    z.strictObject({ ...baseFields, ...completedFields }),
    z.strictObject({ ...baseFields, ...failedFields }),
  ])
  .superRefine((data, ctx) => {
    checkSteps(data, ctx);

    if (data.status !== "running") return;

    const frames = data.updates ?? [];

    frames.forEach((frame, index) => {
      if (frame.status !== "running" && index < frames.length - 1) {
        ctx.addIssue({
          code: "custom",
          message: "Only the last frame may end the job",
          path: ["updates", index, "status"],
        });
      }
    });
  });

export type JobProgressData = z.infer<typeof jobProgressSchema>;

export const jobProgressSkeleton: V2ChatSkeletonShape = "list";
