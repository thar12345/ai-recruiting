import { describe, expect, it, vi } from "vitest";

import type { SourcingExaRunStore } from "../src/sourcing-exa-run-repository.js";
import {
  createSourcingChatExaAdmission,
  sourcingChatCompanyLookupQueriesPerSecond,
} from "../src/sourcing-chat-exa-admission.js";

function adapter(
  admit: ReturnType<typeof vi.fn>,
  cooldown: ReturnType<typeof vi.fn> = vi.fn().mockResolvedValue(undefined),
) {
  return createSourcingChatExaAdmission(
    {
      admitExaRequest:
        admit as unknown as SourcingExaRunStore["admitExaRequest"],
      recordExaRateCooldown:
        cooldown as unknown as SourcingExaRunStore["recordExaRateCooldown"],
    },
    { newAdmissionId: () => "admission-1", now: () => 1_000_000 },
  );
}

describe("the chat's Exa company lookup admission", () => {
  it("admits a company search at the lookup rate and returns the admission it made", async () => {
    const admit = vi.fn().mockResolvedValue({
      nextEligibleAt: new Date(1_000_100),
      outcome: "admitted",
    });
    expect(await adapter(admit).admitExaCompanyLookup()).toEqual({
      admissionId: "admission-1",
      outcome: "admitted",
    });
    expect(admit).toHaveBeenCalledWith({
      admissionId: "admission-1",
      consume: true,
      endpoint: "company_search",
      queriesPerSecond: sourcingChatCompanyLookupQueriesPerSecond,
    });
    expect(sourcingChatCompanyLookupQueriesPerSecond).toBe(10);
  });

  it("turns a waiting gate into the milliseconds until it opens, never below zero", async () => {
    const waiting = vi.fn().mockResolvedValue({
      nextEligibleAt: new Date(1_000_250),
      outcome: "waiting",
    });
    expect(await adapter(waiting).admitExaCompanyLookup()).toEqual({
      outcome: "waiting",
      retryAfterMs: 250,
    });
    const past = vi.fn().mockResolvedValue({
      nextEligibleAt: new Date(999_000),
      outcome: "waiting",
    });
    expect(await adapter(past).admitExaCompanyLookup()).toEqual({
      outcome: "waiting",
      retryAfterMs: 0,
    });
  });

  it.each(["locked", "unavailable"])(
    "reports a %s gate as unavailable",
    async (outcome) => {
      const admit = vi.fn().mockResolvedValue({ outcome });
      expect(await adapter(admit).admitExaCompanyLookup()).toEqual({
        outcome: "unavailable",
      });
    },
  );

  it("lets a store failure through", async () => {
    const admit = vi.fn().mockRejectedValue(new Error("database unavailable"));
    await expect(adapter(admit).admitExaCompanyLookup()).rejects.toThrow(
      "database unavailable",
    );
  });

  it("records a cooldown against the admission that heard it", async () => {
    const cooldown = vi.fn().mockResolvedValue(undefined);
    await adapter(vi.fn(), cooldown).recordExaCompanyLookupCooldown({
      admissionId: "admission-1",
      retryAfterMs: 7_000,
    });
    expect(cooldown).toHaveBeenCalledWith({
      admissionId: "admission-1",
      retryAfterMs: 7_000,
    });
  });
});
