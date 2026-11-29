// @vitest-environment node
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { inngestCheckpoints } from "../test/inngest-checkpoints";
import { createSweepContextRequests } from "./sweep-context-requests";

const correlationId = "99999999-9999-4999-8999-999999999999";

function setup(enabled = true) {
  const sweepContextRequests = vi.fn().mockResolvedValue({
    outcome: "swept",
    queuedCount: 3,
    expiredCount: 1,
    cancelledCount: 2,
    hasMore: true,
  });
  const fn = createSweepContextRequests(
    new Inngest({ id: "synthetic-context-requests", isDev: true }),
    { sweepContextRequests },
    enabled,
    () => correlationId,
  );
  return {
    fn,
    sweepContextRequests,
    run: () =>
      inngestCheckpoints({
        function: fn,
        events: [{ name: "inngest/scheduled.timer", data: {} }],
      }).run(),
  };
}

describe("context request sweep", () => {
  it("declares one serialized sweep every five minutes", () => {
    expect(setup().fn.opts).toMatchObject({
      id: "sweep-context-requests-v1",
      name: "Sweep context requests",
      concurrency: 1,
      retries: 3,
      triggers: [{ cron: "*/5 * * * *" }],
    });
  });

  it("performs no database work while MCP Connect is off", async () => {
    const test = setup(false);
    expect(await test.run()).toEqual({
      result: {
        outcome: "disabled",
        queuedCount: 0,
        expiredCount: 0,
        cancelledCount: 0,
      },
      error: undefined,
    });
    expect(test.sweepContextRequests).not.toHaveBeenCalled();
  });

  it("sweeps one bounded batch and passes the counts through", async () => {
    const test = setup();
    expect(await test.run()).toEqual({
      result: {
        outcome: "swept",
        queuedCount: 3,
        expiredCount: 1,
        cancelledCount: 2,
        hasMore: true,
      },
      error: undefined,
    });
    expect(test.sweepContextRequests).toHaveBeenCalledOnce();
    expect(test.sweepContextRequests).toHaveBeenCalledWith({
      limit: 200,
      correlationId,
    });
  });

  it("returns no identifier", async () => {
    const test = setup();
    const { result } = await test.run();
    expect(JSON.stringify(result)).not.toMatch(
      /[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}/u,
    );
  });

  it("lets a failed sweep retry without claiming it completed", async () => {
    const test = setup();
    test.sweepContextRequests.mockRejectedValue(
      new Error("synthetic sweep failed"),
    );
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });

  it("treats a refused sweep as a failure, not a completed one", async () => {
    const test = setup();
    test.sweepContextRequests.mockResolvedValue({ outcome: "invalid_request" });
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });
});
