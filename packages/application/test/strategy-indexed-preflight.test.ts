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
function fixture() {
  const admit = vi
    .fn<StrategyIndexedPreflightStore["admitStrategyIndexedPreflight"]>()
    .mockImplementation(async ({ claimToken }) => ({
      outcome: "admitted",
      checkId: id(7),
      claimToken,
      field: "current_company_type",
      requestedValue: "PRIVATE_LITERAL",
    }));
  const settle = vi
    .fn<StrategyIndexedPreflightStore["settleStrategyIndexedPreflight"]>()
    .mockResolvedValue("recorded");
  const check = vi.fn<StrategyAutocompletePort["check"]>().mockResolvedValue({
    outcome: "answered",
    suggestions: ["PRIVATE_LITERAL"],
    creditsUsedMilli: null,
    retryAfterMs: null,
  });
  const wait = vi
    .fn<(ms: number) => Promise<void>>()
    .mockResolvedValue(undefined);
  return {
    admit,
    settle,
    check,
    wait,
    ports: {
      store: {
        admitStrategyIndexedPreflight: admit,
        settleStrategyIndexedPreflight: settle,
      },
      provider: { check },
      wait,
      newClaimToken: () => id(8),
    },
  };
}
describe("explicit indexed preflight", () => {
  it("bounds one action to five admitted requests and returns no literals", async () => {
    const f = fixture();
    const result = await checkStrategyIndexedValues(input, f.ports);
    expect(result).toEqual({ outcome: "checked", checkedCount: 5 });
    expect(f.admit).toHaveBeenCalledTimes(5);
    expect(f.check).toHaveBeenCalledTimes(5);
    expect(f.settle).toHaveBeenCalledTimes(5);
    expect(f.wait).toHaveBeenCalledTimes(4);
    expect(f.check).toHaveBeenCalledWith({
      field: "current_company_type",
      requestedValue: "PRIVATE_LITERAL",
    });
    expect(JSON.stringify(result)).not.toContain("PRIVATE_LITERAL");
  });
  it.each([
    "waiting",
    "complete",
    "forbidden",
    "stale",
    "unavailable",
  ] as const)("never calls provider after %s admission", async (outcome) => {
    const f = fixture();
    f.admit.mockResolvedValue({ outcome });
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome,
      checkedCount: 0,
    });
    expect(f.check).not.toHaveBeenCalled();
  });
  it("settles provider failures as unknown before stopping", async () => {
    const f = fixture();
    f.check.mockRejectedValue(new Error("PRIVATE_ERROR"));
    expect(await checkStrategyIndexedValues(input, f.ports)).toEqual({
      outcome: "unavailable",
      checkedCount: 1,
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
  it.each([
    { creditsUsedMilli: 1, retryAfterMs: null },
    { creditsUsedMilli: 0, retryAfterMs: 10000 },
  ])("stops immediately on billing or cooldown", async (metadata) => {
    const f = fixture();
    f.check.mockResolvedValue({
      outcome: "answered",
      suggestions: [],
      ...metadata,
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
    });
    expect(f.check).toHaveBeenCalledTimes(1);
  });
});
