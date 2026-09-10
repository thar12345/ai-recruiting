import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { SendingMailHistoryStore } from "@provena/application";

import { createSendingHistoryReadRuntime } from "./sending-history";

const store: SendingMailHistoryStore = {
  commitPage: vi.fn(),
};

describe("SND-15 provider history composition", () => {
  it.each([
    [{}, null],
    [{}, { fetchApi: vi.fn(), mailStore: store }],
    [{ instantlyApiKey: "synthetic-key" }, null],
  ] as const)(
    "stays unavailable without both provider and persistence boundaries",
    (config, dependencies) => {
      expect(createSendingHistoryReadRuntime(config, dependencies)).toBeNull();
    },
  );

  it("projects the real adapter to read-only mail, delivery, and subscription capabilities", () => {
    const fetchApi = vi.fn();
    const runtime = createSendingHistoryReadRuntime(
      { instantlyApiKey: "synthetic-key" },
      { fetchApi, mailStore: store },
    );

    expect(runtime).not.toBeNull();
    expect(Object.keys(runtime?.mailProcessors ?? {}).sort()).toEqual([
      "inbound",
      "outbound",
    ]);
    expect(Object.keys(runtime?.deliveryProvider ?? {})).toEqual([
      "listWebhookDeliveries",
    ]);
    expect(Object.keys(runtime?.subscriptionProvider ?? {}).sort()).toEqual([
      "listWebhooks",
      "readWebhook",
    ]);
    expect(runtime?.subscriptionProvider).not.toHaveProperty("createWebhook");
    expect(runtime?.subscriptionProvider).not.toHaveProperty("resumeWebhook");
    expect(runtime?.subscriptionProvider).not.toHaveProperty("updateWebhook");
    expect(Object.isFrozen(runtime)).toBe(true);
    expect(Object.isFrozen(runtime?.mailProcessors)).toBe(true);
    expect(Object.isFrozen(runtime?.deliveryProvider)).toBe(true);
    expect(Object.isFrozen(runtime?.subscriptionProvider)).toBe(true);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
