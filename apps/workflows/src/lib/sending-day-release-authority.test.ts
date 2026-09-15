import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { SendingDayAuthorizationDatabaseStore } from "@provena/database";

import { bindSendingDayReleaseAuthority } from "./sending-day-release-authority";

const request = Object.freeze({
  providerCampaignId: "00000000-0000-4000-8000-000000000001",
  requestOutboxId: "00000000-0000-4000-8000-000000000002",
  caller: "resume" as const,
  correlationId: "00000000-0000-4000-8000-000000000003",
});

describe("sending day release authority binding", () => {
  it.each([
    {
      instantlyProviderExecutionEnabled: false,
      sendingReleaseEnabled: true,
      instantlyApiKey: "synthetic",
    },
    {
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: false,
      instantlyApiKey: "synthetic",
    },
    { instantlyProviderExecutionEnabled: true, sendingReleaseEnabled: true },
  ])(
    "leaves the default-deny loader unchanged without every gate: %j",
    (config) => {
      const store = {} as SendingDayAuthorizationDatabaseStore;
      expect(bindSendingDayReleaseAuthority(store, config)).toBe(store);
    },
  );

  it("binds only the configured credential and leaves event identity/shared store unchanged", async () => {
    const load = vi.fn(async () => ({ outcome: "blocked" as const, request }));
    const pause = vi.fn();
    const store = {
      loadNextSendingDayControl: load,
      loadPauseSendingDayControl: pause,
    } as unknown as SendingDayAuthorizationDatabaseStore;
    const credential = "synthetic-day-credential";
    const bound = bindSendingDayReleaseAuthority(store, {
      instantlyApiKey: credential,
      instantlyProviderExecutionEnabled: true,
      sendingReleaseEnabled: true,
    });
    // The extra store-level argument cannot replace the composition's binding.
    const result = await bound.loadNextSendingDayControl(
      request,
      "sha256:attacker",
    );
    expect(load).toHaveBeenCalledExactlyOnceWith(
      request,
      `sha256:${createHash("sha256").update(credential).digest("hex")}`,
    );
    expect(result).toEqual({ outcome: "blocked", request });
    expect(Object.keys(result.request)).toEqual(Object.keys(request));
    expect(JSON.stringify(result)).not.toContain(credential);
    expect(bound.loadPauseSendingDayControl).toBe(pause);
    expect(store.loadNextSendingDayControl).toBe(load);
    expect(bound).not.toBe(store);
  });
});
