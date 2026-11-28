// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  jobProgressFooterItems,
  jobProgressFrames,
  jobProgressNextDay,
} from "./job-progress-format";
import type { JobProgressData } from "./schema";

const sixAm = Date.UTC(2026, 10, 27, 6, 0);

describe("jobProgressNextDay", () => {
  it("says today for the same UTC day", () => {
    expect(jobProgressNextDay(sixAm, Date.UTC(2026, 10, 27, 18, 0))).toBe(
      "today",
    );
  });

  it("says tomorrow for the next UTC day, even a minute after midnight", () => {
    expect(jobProgressNextDay(sixAm, Date.UTC(2026, 10, 28, 6, 0))).toBe(
      "tomorrow",
    );
    expect(
      jobProgressNextDay(
        Date.UTC(2026, 10, 27, 23, 59),
        Date.UTC(2026, 10, 28, 0, 1),
      ),
    ).toBe("tomorrow");
  });

  it("says other from two days on", () => {
    expect(jobProgressNextDay(sixAm, Date.UTC(2026, 10, 29, 6, 0))).toBe(
      "other",
    );
  });
});

describe("jobProgressFooterItems", () => {
  const steps = [{ label: "Step", status: "done" as const }];

  it("lists a running job's age and spend", () => {
    expect(
      jobProgressFooterItems(
        { status: "running", steps, startedMinutesAgo: 2, spendCents: 1240 },
        "sourcingCycle",
      ),
    ).toEqual([
      { kind: "started", minutes: 2 },
      { kind: "spentSoFar", cents: 1240 },
    ]);
  });

  it("lists when a finished job ended, its next run and its spend", () => {
    expect(
      jobProgressFooterItems(
        {
          status: "completed",
          steps,
          finishedAt: sixAm,
          nextRunAt: Date.UTC(2026, 10, 28, 6, 0),
          spendCents: 3140,
        },
        "refresh",
      ),
    ).toEqual([
      { kind: "finishedAt", at: sixAm },
      {
        kind: "next",
        at: Date.UTC(2026, 10, 28, 6, 0),
        day: "tomorrow",
        job: "refresh",
      },
      { kind: "spent", cents: 3140 },
    ]);
  });

  it("says just now, with no next run, when the finish time is unknown", () => {
    expect(
      jobProgressFooterItems(
        { status: "completed", steps, finishedAt: null, nextRunAt: sixAm },
        "refresh",
      ),
    ).toEqual([{ kind: "finishedJustNow" }]);
  });
});

describe("jobProgressFrames", () => {
  const steps = [{ label: "Step", status: "pending" as const }];

  it("starts with the card itself, then each poll", () => {
    const data: JobProgressData = {
      job: "refresh",
      title: "Refresh",
      status: "running",
      steps,
      startedMinutesAgo: 0,
      spendCents: 0,
      updates: [
        {
          status: "completed",
          steps: [{ label: "Step", status: "done" }],
          finishedAt: null,
        },
      ],
    };

    expect(jobProgressFrames(data).map(({ status }) => status)).toEqual([
      "running",
      "completed",
    ]);
  });

  it("is only the card for a job that has ended", () => {
    expect(
      jobProgressFrames({
        job: "enrichment",
        title: "Enrich",
        status: "failed",
        steps: [{ label: "Step", status: "failed" }],
        reason: "Timed out.",
        chargedCents: 0,
      }),
    ).toHaveLength(1);
  });
});
