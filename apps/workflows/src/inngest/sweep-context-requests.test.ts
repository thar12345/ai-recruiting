// @vitest-environment node
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import { inngestCheckpoints } from "../test/inngest-checkpoints";
import {
  createSweepContextRequests,
  roleInputImportBatchSize,
} from "./sweep-context-requests";

const correlationId = "99999999-9999-4999-8999-999999999999";

const importCorrelationId = "88888888-8888-4888-8888-888888888888";

function setup(enabled = true) {
  const sweepContextRequests = vi.fn().mockResolvedValue({
    outcome: "swept",
    queuedCount: 3,
    expiredCount: 1,
    cancelledCount: 2,
    hasMore: true,
  });
  const importRoleInputsAsContext = vi.fn().mockResolvedValue({
    outcome: "imported",
    importedCount: 4,
    duplicateCount: 1,
    refusedCount: 2,
    hasMore: true,
  });
  const correlationIds = [correlationId, importCorrelationId];
  const fn = createSweepContextRequests(
    new Inngest({ id: "synthetic-context-requests", isDev: true }),
    { sweepContextRequests, importRoleInputsAsContext },
    enabled,
    () => correlationIds.shift() ?? importCorrelationId,
  );
  return {
    fn,
    sweepContextRequests,
    importRoleInputsAsContext,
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
        roleInputs: {
          importedCount: 0,
          duplicateCount: 0,
          refusedCount: 0,
          hasMore: false,
        },
      },
      error: undefined,
    });
    expect(test.sweepContextRequests).not.toHaveBeenCalled();
    expect(test.importRoleInputsAsContext).not.toHaveBeenCalled();
  });

  it("sweeps one bounded batch and passes the counts through", async () => {
    const test = setup();
    const { result } = await test.run();
    expect(result).toMatchObject({
      outcome: "swept",
      queuedCount: 3,
      expiredCount: 1,
      cancelledCount: 2,
      hasMore: true,
    });
    expect(test.sweepContextRequests).toHaveBeenCalledOnce();
    expect(test.sweepContextRequests).toHaveBeenCalledWith({
      limit: 200,
      correlationId,
    });
  });

  it("then imports one small batch of role inputs under its own correlation id", async () => {
    const test = setup();
    expect(roleInputImportBatchSize).toBe(25);
    expect(await test.run()).toEqual({
      result: {
        outcome: "swept",
        queuedCount: 3,
        expiredCount: 1,
        cancelledCount: 2,
        hasMore: true,
        roleInputs: {
          importedCount: 4,
          duplicateCount: 1,
          refusedCount: 2,
          hasMore: true,
        },
      },
      error: undefined,
    });
    expect(test.importRoleInputsAsContext).toHaveBeenCalledOnce();
    expect(test.importRoleInputsAsContext).toHaveBeenCalledWith({
      limit: 25,
      correlationId: importCorrelationId,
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

  it("does not import after a sweep that failed", async () => {
    const test = setup();
    test.sweepContextRequests.mockRejectedValue(
      new Error("synthetic sweep failed"),
    );
    await test.run();
    expect(test.importRoleInputsAsContext).not.toHaveBeenCalled();
  });

  it("lets a failed import retry without claiming it completed", async () => {
    const test = setup();
    test.importRoleInputsAsContext.mockRejectedValue(
      new Error("synthetic import failed"),
    );
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });

  it("treats a refused import as a failure, not a completed one", async () => {
    const test = setup();
    test.importRoleInputsAsContext.mockResolvedValue({
      outcome: "invalid_request",
    });
    const outcome = await test.run();
    expect(outcome.error).toBeDefined();
    expect(outcome.result).toBeUndefined();
  });
});
