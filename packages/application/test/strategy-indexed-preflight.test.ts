import { describe, expect, it, vi } from "vitest";
import {
  checkStrategyIndexedValues,
  type StrategyIndexedPreflightStore,
  type StrategyAutocompletePort,
} from "../src/strategy-indexed-preflight.ts";
const id = (n: number) =>
  `a5150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const input = {
  actorMemberId: id(1),
  actorAuthUserId: id(2),
  roleId: id(3),
  strategyVersionId: id(4),
  correlationId: id(5),
};
function fixture(unchecked = 7) {
  let clock = 0;
  let remaining = unchecked;
  const admit = vi
    .fn<StrategyIndexedPreflightStore["admitStrategyIndexedPreflight"]>()
    .mockImplementation(async ({ claimToken }) =>
      remaining === 0
        ? { outcome: "complete" }
        : {
            outcome: "admitted",
            checkId: id(7),
            claimToken,
            field: "person_region",
            requestedValue: "PRIVATE_LITERAL",
            remainingCount: remaining,
          },
    );
  const settle = vi
    .fn<StrategyIndexedPreflightStore["settleStrategyIndexedPreflight"]>()
    .mockImplementation(async () => {
      remaining -= 1;
      return "recorded";
    });
  const check = vi.fn<StrategyAutocompletePort["check"]>().mockResolvedValue({
    outcome: "answered",
    suggestions: ["PRIVATE_LITERAL"],
    creditsUsedMilli: null,
    retryAfterMs: null,
  });
  const wait = vi
    .fn<(ms: number) => Promise<void>>()
    .mockImplementation(async (milliseconds) => {
      clock += milliseconds;
    });
  return {
    admit,
    settle,
    check,
    wait,
    elapsed: () => clock,
    ports: {
      store: {
        admitStrategyIndexedPreflight: admit,
        settleStrategyIndexedPreflight: settle,
      },
      provider: { check },
      wait,
      now: () => clock,
      newClaimToken: () => id(8),
    },
  };
}
describe("explicit indexed preflight", () => {
  it("bounds one action to five admitted requests and returns no literals", async () => {
    const f = fixture();
    const result = await checkStrategyIndexedValues(input, f.ports);
    expect(result).toEqual({
      outcome: "checked",
      checkedCount: 5,
      remainingCount: 2,
      retryAfterSeconds: null,
    });
    expect(f.admit).toHaveBeenCalledTimes(5);
    expect(f.check).toHaveBeenCalledTimes(5);
    expect(f.settle).toHaveBeenCalledTimes(5);
    expect(f.wait.mock.calls).toEqual([[1_334], [1_334], [1_334], [1_334]]);
    expect(f.check).toHaveBeenCalledWith({
      field: "person_region",
      requestedValue: "PRIVATE_LITERAL",
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_LITERAL");
  });
  it("finishes without another admission once the last value is checked", async () => {
    const f = fixture(2);
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "complete",
      checkedCount: 2,
      remainingCount: 0,
      retryAfterSeconds: null,
    });
    expect(f.admit).toHaveBeenCalledTimes(2);
  });
  it.each(["complete", "forbidden", "stale", "unavailable"] as const)(
    "never calls provider after %s admission",
    async (outcome) => {
      const f = fixture();
      f.admit.mockResolvedValue({ outcome });
      expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
        outcome,
        checkedCount: 0,
        remainingCount: outcome === "complete" ? 0 : null,
        retryAfterSeconds: null,
      });
      expect(f.check).not.toHaveBeenCalled();
    },
  );
  it("waits out every provider cooldown that ends inside the action budget", async () => {
    // Three region values, each answered with the observed 60 s cooldown.
    const f = fixture(3);
    f.check.mockResolvedValue({
      outcome: "answered",
      suggestions: ["PRIVATE_LITERAL"],
      creditsUsedMilli: 0,
      retryAfterMs: 60_000,
    });
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "complete",
      checkedCount: 3,
      remainingCount: 0,
      retryAfterSeconds: null,
    });
    expect(f.wait.mock.calls).toEqual([[60_500], [60_500]]);
    expect(f.check).toHaveBeenCalledTimes(3);
  });
  it("stops with progress when the next cooldown would outlast the budget", async () => {
    const f = fixture(5);
    f.check.mockResolvedValue({
      outcome: "answered",
      suggestions: ["PRIVATE_LITERAL"],
      creditsUsedMilli: 0,
      retryAfterMs: 60_000,
    });
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "waiting",
      checkedCount: 3,
      remainingCount: 2,
      retryAfterSeconds: 60,
    });
    expect(f.check).toHaveBeenCalledTimes(3);
    expect(f.elapsed()).toBeLessThanOrEqual(150_000);
  });
  it("waits out an occupied permit before admitting, within the budget", async () => {
    const f = fixture(1);
    f.admit.mockResolvedValueOnce({
      outcome: "waiting",
      remainingCount: 1,
      retryAfterMs: 45_000,
    });
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "complete",
      checkedCount: 1,
      remainingCount: 0,
      retryAfterSeconds: null,
    });
    expect(f.wait.mock.calls).toEqual([[45_500]]);
  });
  it("reports a permit held beyond the budget without calling the provider", async () => {
    const f = fixture(3);
    f.admit.mockResolvedValue({
      outcome: "waiting",
      remainingCount: 3,
      retryAfterMs: 200_000,
    });
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "waiting",
      checkedCount: 0,
      remainingCount: 3,
      retryAfterSeconds: 200,
    });
    expect(f.wait).not.toHaveBeenCalled();
    expect(f.check).not.toHaveBeenCalled();
  });
  it("bounds consecutive short waits", async () => {
    const f = fixture(3);
    f.admit.mockResolvedValue({
      outcome: "waiting",
      remainingCount: 3,
      retryAfterMs: 0,
    });
    expect((await checkStrategyIndexedValues(input, f.ports)).outcome).toBe(
      "waiting",
    );
    expect(f.wait).toHaveBeenCalledTimes(8);
    expect(f.check).not.toHaveBeenCalled();
  });
  it("settles provider failures as unknown before stopping", async () => {
    const f = fixture();
    f.check.mockRejectedValue(new Error("PRIVATE_ERROR"));
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "unavailable",
      checkedCount: 1,
      remainingCount: 6,
      retryAfterSeconds: null,
    });
    expect(f.settle).toHaveBeenCalledWith({
      checkId: id(7),
      claimToken: id(8),
      observation: {
        outcome: "unverified",
        suggestions: [],
        creditsUsedMilli: null,
        retryAfterMs: null,
      },
    });
    expect(f.admit).toHaveBeenCalledTimes(1);
  });
  it("stops immediately on billing, even with a short cooldown", async () => {
    const f = fixture();
    f.check.mockResolvedValue({
      outcome: "answered",
      suggestions: [],
      creditsUsedMilli: 1,
      retryAfterMs: 1_000,
    });
    expect((await checkStrategyIndexedValues(input, f.ports)).outcome).toBe(
      "unavailable",
    );
    expect(f.settle).toHaveBeenCalledTimes(1);
    expect(f.admit).toHaveBeenCalledTimes(1);
    expect(f.wait).not.toHaveBeenCalled();
  });
  it("never retries HTTP after a lost settlement acknowledgement", async () => {
    const f = fixture();
    f.settle.mockRejectedValue(new Error("lost acknowledgement"));
    await expect(checkStrategyIndexedValues(input, f.ports)).rejects.toThrow(
      "lost acknowledgement",
    );
    expect(f.check).toHaveBeenCalledTimes(1);
  });
  it("stale settlement cannot advance to another call", async () => {
    const f = fixture();
    f.settle.mockResolvedValue("stale");
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "stale",
      checkedCount: 0,
      remainingCount: 7,
      retryAfterSeconds: null,
    });
    expect(f.check).toHaveBeenCalledTimes(1);
  });
});
