import { describe, expect, it, vi } from "vitest";
import {
  retryRetainedSendingAttribution,
  type RetainedSendingAttributionPort,
} from "../../src/index.ts";

describe("retained sending attribution", () => {
  it("repairs in due order in separate calls and returns counts only", async () => {
    const now = new Date("2026-10-23T15:00:00Z");
    const ids = ["first", "followup", "ambiguous", "stale"];
    const outcomes = [
      "attributed",
      "attributed",
      "fulfilled",
      "ineligible",
    ] as const;
    const retry =
      vi.fn<
        RetainedSendingAttributionPort["retryRetainedSendingAttribution"]
      >();
    for (const outcome of outcomes) retry.mockResolvedValueOnce(outcome);
    const list = vi.fn().mockResolvedValue(ids);
    const result = await retryRetainedSendingAttribution(
      {
        listRetryableSendingAttribution: list,
        retryRetainedSendingAttribution: retry,
      },
      () => now,
      new Date(now.valueOf() + 60_000),
    );
    expect(list).toHaveBeenCalledWith({ limit: 50, now });
    expect(retry.mock.calls.map(([request]) => request.evidenceId)).toEqual(
      ids,
    );
    expect(result).toEqual({
      examined: 4,
      attributed: 2,
      fulfilled: 1,
      unresolved: 0,
      ineligible: 1,
      failures: 0,
      deferred: false,
    });
  });
  it("reports failed transactions and continues unrelated evidence", async () => {
    const retry = vi
      .fn()
      .mockRejectedValueOnce(new Error("private content"))
      .mockResolvedValueOnce("attributed");
    const result = await retryRetainedSendingAttribution(
      {
        listRetryableSendingAttribution: async () => ["first", "second"],
        retryRetainedSendingAttribution: retry,
      },
      () => new Date("2026-10-23"),
      new Date("2026-10-24"),
    );
    expect(result).toEqual({
      examined: 2,
      attributed: 1,
      fulfilled: 0,
      unresolved: 0,
      ineligible: 0,
      failures: 1,
      deferred: false,
    });
    expect(JSON.stringify(result)).not.toContain("private content");
  });
  it("defers before reading when the run budget is spent", async () => {
    const list = vi.fn();
    const result = await retryRetainedSendingAttribution(
      {
        listRetryableSendingAttribution: list,
        retryRetainedSendingAttribution: vi.fn(),
      },
      () => new Date("2026-10-24"),
      new Date("2026-10-24"),
    );
    expect(result.deferred).toBe(true);
    expect(list).not.toHaveBeenCalled();
  });
  it("reports discovery failure without exposing database errors", async () => {
    const result = await retryRetainedSendingAttribution(
      {
        listRetryableSendingAttribution: vi
          .fn()
          .mockRejectedValue(new Error("private content")),
        retryRetainedSendingAttribution: vi.fn(),
      },
      () => new Date("2026-10-23"),
      new Date("2026-10-24"),
    );
    expect(result.failures).toBe(1);
    expect(result.examined).toBe(0);
  });
});
