// @vitest-environment node
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { createRaiseUnbookedCandidateTasks } from "./raise-unbooked-candidate-tasks";

function setup() {
  const now = new Date("2026-11-30T15:23:00Z");
  const raiseUnbookedCandidateTasks = vi
    .fn()
    .mockResolvedValue({ raisedCount: 2, closedCount: 1 });
  const fn = createRaiseUnbookedCandidateTasks(
    new Inngest({ id: "synthetic-unbooked", isDev: true }),
    { raiseUnbookedCandidateTasks },
    () => now,
  );
  return {
    fn,
    now,
    raiseUnbookedCandidateTasks,
    run: () =>
      inngestCheckpoints({
        function: fn,
        events: [{ name: "inngest/scheduled.timer", data: {} }],
      }).run(),
  };
}

describe("hourly unbooked candidate tasks", () => {
  it("declares one hourly serialized sweep", () => {
    expect(setup().fn.opts).toMatchObject({
      id: "raise-unbooked-candidate-tasks-v1",
      concurrency: 1,
      retries: 3,
      triggers: [{ cron: "23 * * * *" }],
    });
  });

  it("passes the time and a bounded batch, returning counts only", async () => {
    const test = setup();
    expect(await test.run()).toEqual({
      result: { outcome: "completed", raisedCount: 2, closedCount: 1 },
      error: undefined,
    });
    expect(test.raiseUnbookedCandidateTasks).toHaveBeenCalledExactlyOnceWith({
      now: test.now,
      limit: 100,
    });
  });

  it("takes further batches while one is full, at most five per run", async () => {
    const test = setup();
    test.raiseUnbookedCandidateTasks.mockResolvedValue({
      raisedCount: 100,
      closedCount: 0,
    });
    expect((await test.run()).result).toEqual({
      outcome: "completed",
      raisedCount: 500,
      closedCount: 0,
    });
    expect(test.raiseUnbookedCandidateTasks).toHaveBeenCalledTimes(5);
  });

  it("lets a failed sweep retry without claiming it completed", async () => {
    const test = setup();
    test.raiseUnbookedCandidateTasks.mockRejectedValue(
      new Error("synthetic sweep failed"),
    );
    expect((await test.run()).error).toBeDefined();
  });
});
