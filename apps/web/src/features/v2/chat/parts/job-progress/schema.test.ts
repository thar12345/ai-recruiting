// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  jobProgressFailedSample,
  jobProgressRefreshRunningSample,
  jobProgressRunningSample,
  jobProgressSample,
} from "@/features/v2/sample-data/chat/job-progress";

import { resolveV2ChatPart } from "../validate";
import { jobProgressMaxSteps, jobProgressSchema } from "./schema";

const done = { label: "Step", status: "done" } as const;
const running = {
  job: "refresh",
  title: "Refresh",
  status: "running",
  steps: [{ label: "Step", status: "inProgress" }],
  startedMinutesAgo: 1,
  spendCents: 100,
} as const;

function rejects(data: unknown): boolean {
  return !jobProgressSchema.safeParse(data).success;
}

describe("jobProgressSchema", () => {
  it("accepts every sample", () => {
    for (const sample of [
      jobProgressSample,
      jobProgressRefreshRunningSample,
      jobProgressRunningSample,
      jobProgressFailedSample,
    ]) {
      expect(jobProgressSchema.safeParse(sample).success).toBe(true);
    }
  });

  it("rejects a running job with a failed step", () => {
    expect(
      rejects({ ...running, steps: [{ label: "Step", status: "failed" }] }),
    ).toBe(true);
  });

  it("rejects a completed job with a step still to do", () => {
    expect(
      rejects({
        job: "refresh",
        title: "Refresh",
        status: "completed",
        steps: [done, { label: "Next", status: "pending" }],
        finishedAt: null,
      }),
    ).toBe(true);
  });

  it("rejects a failed job with no failed step", () => {
    expect(
      rejects({
        job: "enrichment",
        title: "Enrich",
        status: "failed",
        steps: [done],
        reason: "Timed out.",
        chargedCents: 0,
      }),
    ).toBe(true);
  });

  it("rejects a poll frame that disagrees with its own steps", () => {
    expect(
      rejects({
        ...running,
        updates: [
          {
            status: "completed",
            steps: [{ label: "Step", status: "inProgress" }],
            finishedAt: null,
          },
        ],
      }),
    ).toBe(true);
  });

  it("rejects a poll frame that ends the job before the last frame", () => {
    const finished = { status: "completed", steps: [done], finishedAt: null };

    expect(
      rejects({
        ...running,
        updates: [finished, { ...finished, spendCents: 5 }],
      }),
    ).toBe(true);
    expect(rejects({ ...running, updates: [finished] })).toBe(false);
  });

  it("rejects a status the card does not know, no steps, too many steps and a negative cost", () => {
    expect(rejects({ ...running, status: "queued" })).toBe(true);
    expect(rejects({ ...running, steps: [] })).toBe(true);
    expect(
      rejects({
        ...running,
        steps: Array.from({ length: jobProgressMaxSteps + 1 }, () => ({
          label: "Step",
          status: "pending",
        })),
      }),
    ).toBe(true);
    expect(rejects({ ...running, spendCents: -1 })).toBe(true);
    expect(rejects({ ...running, extra: true })).toBe(true);
  });

  it("makes the chat show the unsupported card for an invalid payload", () => {
    expect(
      resolveV2ChatPart({
        kind: "job-progress",
        data: { ...running, status: "queued" },
      }),
    ).toEqual({ status: "unsupported" });
    expect(
      resolveV2ChatPart({
        kind: "job-progress",
        data: { ...running, steps: Array.from({ length: 9 }, () => done) },
      }),
    ).toEqual({ status: "unsupported" });
  });
});
