import { describe, expect, it } from "vitest";

import type { ChatJobWatch } from "@/features/chat/job-watch-contract";

import {
  executedRunId,
  candidatesTabHref,
  toJobStatusModel,
} from "./job-watch-view-model";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function watch(overrides: Partial<ChatJobWatch> = {}): ChatJobWatch {
  return {
    costCapMicroUsd: null,
    costMicroUsd: 0,
    failureCode: null,
    matchCount: null,
    nearMissCount: null,
    roleId: id(8),
    runId: id(9),
    runNumber: 2,
    scannedCount: null,
    settledAt: null,
    state: "queued",
    toolCallId: id(5),
    watchId: id(4),
    ...overrides,
  };
}

const summary = (steps: ReturnType<typeof toJobStatusModel>["steps"]) =>
  steps.map(({ count, key, status }) =>
    count === null ? `${key}:${status}` : `${key}:${status}:${String(count)}`,
  );

describe("a job in flight", () => {
  it("starts at the first step, also before its watch has been read", () => {
    for (const model of [toJobStatusModel(null), toJobStatusModel(watch())]) {
      expect(summary(model.steps)).toEqual([
        "queued:current",
        "searching:waiting",
        "judging:waiting",
      ]);
      expect(model.end).toBeNull();
    }
  });

  it("is searching while nothing has been read", () => {
    for (const scannedCount of [null, 0])
      expect(
        summary(
          toJobStatusModel(watch({ scannedCount, state: "searching" })).steps,
        ),
      ).toEqual(["queued:done", "searching:current", "judging:waiting"]);
  });

  it("reads profiles while searching once some have been scanned", () => {
    expect(
      summary(
        toJobStatusModel(watch({ scannedCount: 40, state: "searching" })).steps,
      ),
    ).toEqual([
      "queued:done",
      "searching:done",
      "reading:current:40",
      "judging:waiting",
    ]);
  });

  it("is judging, with the profiles it read kept as done", () => {
    expect(
      summary(
        toJobStatusModel(watch({ scannedCount: 40, state: "judging" })).steps,
      ),
    ).toEqual([
      "queued:done",
      "searching:done",
      "reading:done:40",
      "judging:current",
    ]);
    expect(
      summary(toJobStatusModel(watch({ state: "judging" })).steps),
    ).toEqual(["queued:done", "searching:done", "judging:current"]);
  });

  it("names exactly one current step, and none after a waiting one", () => {
    for (const state of ["queued", "searching", "judging"] as const)
      for (const scannedCount of [null, 12]) {
        const steps = toJobStatusModel(watch({ scannedCount, state })).steps;
        expect(steps.filter((step) => step.status === "current")).toHaveLength(
          1,
        );
        const order = steps.map((step) => step.status);
        expect(order.join(",")).toMatch(/^(done,)*current(,waiting)*$/u);
      }
  });
});

describe("a job that ended", () => {
  it("is done with its match counts and no steps", () => {
    const model = toJobStatusModel(
      watch({
        matchCount: 7,
        nearMissCount: 3,
        settledAt: "2026-11-13T10:00:00.000Z",
        state: "done",
      }),
    );
    expect(model.end).toEqual({
      kind: "done",
      matchCount: 7,
      nearMissCount: 3,
    });
    expect(model.steps).toEqual([]);
  });

  it("is done with no counts when the run recorded none", () => {
    expect(
      toJobStatusModel(
        watch({ settledAt: "2026-11-13T10:00:00.000Z", state: "done" }),
      ).end,
    ).toEqual({ kind: "done", matchCount: null, nearMissCount: null });
  });

  it("is failed with its code, known or not", () => {
    expect(
      toJobStatusModel(
        watch({
          failureCode: "provider_timeout",
          settledAt: "2026-11-13T10:00:00.000Z",
          state: "failed",
        }),
      ).end,
    ).toEqual({ failureCode: "provider_timeout", kind: "failed" });
    expect(
      toJobStatusModel(
        watch({ settledAt: "2026-11-13T10:00:00.000Z", state: "failed" }),
      ).end,
    ).toEqual({ failureCode: null, kind: "failed" });
  });

  it("is stopped", () => {
    const model = toJobStatusModel(
      watch({ settledAt: "2026-11-13T10:00:00.000Z", state: "stopped" }),
    );
    expect(model.end).toEqual({ kind: "stopped" });
    expect(model.steps).toEqual([]);
  });
});

describe("the links and figures around it", () => {
  it("links to the Role's Candidates tab only", () => {
    expect(toJobStatusModel(watch()).roleHref).toBe(
      `/roles/${id(8)}/candidates`,
    );
    expect(candidatesTabHref("a b")).toBe("/roles/a%20b/candidates");
  });

  it("has no link before the watch is read or when its run is gone", () => {
    expect(toJobStatusModel(null).roleHref).toBeNull();
    expect(toJobStatusModel(watch({ roleId: null })).roleHref).toBeNull();
  });

  it("shows spend only once the search has cost something", () => {
    expect(toJobStatusModel(watch()).spend).toBeNull();
    expect(toJobStatusModel(watch({ costMicroUsd: null })).spend).toBeNull();
    expect(
      toJobStatusModel(
        watch({ costCapMicroUsd: 500_000, costMicroUsd: 21_000 }),
      ).spend,
    ).toEqual({ capMicroUsd: 500_000, costMicroUsd: 21_000 });
    expect(toJobStatusModel(watch({ costMicroUsd: 21_000 })).spend).toEqual({
      capMicroUsd: null,
      costMicroUsd: 21_000,
    });
  });

  it("carries the run number", () => {
    expect(toJobStatusModel(watch()).runNumber).toBe(2);
    expect(toJobStatusModel(null).runNumber).toBeNull();
  });
});

describe("executedRunId", () => {
  it("names the run an executed proposal started", () => {
    expect(
      executedRunId({
        result: { runId: id(9), runNumber: 2 },
        status: "executed",
      }),
    ).toBe(id(9));
  });

  it.each([
    [
      "a proposal that did not execute",
      { result: { runId: id(9) }, status: "failed" },
    ],
    [
      "a partly executed one",
      { result: { runId: id(9) }, status: "partially_executed" },
    ],
    ["no result", { result: null, status: "executed" }],
    ["no run id", { result: { runNumber: 2 }, status: "executed" }],
    [
      "a run id that is not a string",
      { result: { runId: 5 }, status: "executed" },
    ],
    [
      "a run id that is not a uuid",
      { result: { runId: "r1" }, status: "executed" },
    ],
  ])("names none for %s", (_name, proposal) => {
    expect(executedRunId(proposal)).toBeNull();
  });
});

describe("the pack opener of a finished search", () => {
  const done = watch({
    matchCount: 7,
    settledAt: "2026-11-13T10:05:00.000Z",
    state: "done",
  });

  it("names the run, its Role and the tool call that started it", () => {
    expect(toJobStatusModel(done).opener).toEqual({
      packId: done.runId,
      roleId: done.roleId,
      toolCallId: done.toolCallId,
    });
  });

  it("is absent until the search is done, and when the Role is unknown", () => {
    expect(toJobStatusModel(null).opener).toBeNull();
    for (const state of ["queued", "searching", "judging"] as const) {
      expect(toJobStatusModel(watch({ state })).opener).toBeNull();
    }
    for (const state of ["failed", "stopped"] as const) {
      expect(
        toJobStatusModel(
          watch({ settledAt: "2026-11-13T10:05:00.000Z", state }),
        ).opener,
      ).toBeNull();
    }
    expect(toJobStatusModel({ ...done, roleId: null }).opener).toBeNull();
  });
});
