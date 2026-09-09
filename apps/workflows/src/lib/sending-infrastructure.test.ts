import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createSendingCampaign } from "./sending-infrastructure";

describe("SND-06 provider composition", () => {
  it.each([
    [false, undefined],
    [false, "synthetic-key"],
    [true, undefined],
  ] as const)(
    "is unavailable unless both exact gate and key are present",
    (snd06InactiveCampaignEnabled, instantlyApiKey) => {
      expect(
        createSendingCampaign(
          {
            snd06InactiveCampaignEnabled,
            ...(instantlyApiKey === undefined ? {} : { instantlyApiKey }),
          },
          { fetchApi: vi.fn() },
        ),
      ).toBeNull();
    },
  );

  it("projects the real adapter to the exact inactive-campaign capability set", () => {
    const fetchApi = vi.fn();
    const adapter = createSendingCampaign(
      {
        instantlyApiKey: "synthetic-key",
        snd06InactiveCampaignEnabled: true,
      },
      { fetchApi },
    );

    expect(adapter).not.toBeNull();
    expect(Object.keys(adapter ?? {}).sort()).toEqual([
      "createCampaign",
      "listCampaigns",
      "readCampaign",
    ]);
    expect(Object.isFrozen(adapter)).toBe(true);
    expect(adapter).not.toHaveProperty("provider");
    expect(adapter).not.toHaveProperty("activateCampaign");
    expect(adapter).not.toHaveProperty("addLeads");
    expect(adapter).not.toHaveProperty("listLeads");
    expect(adapter).not.toHaveProperty("createWebhook");
    expect(adapter).not.toHaveProperty("listWebhooks");
    expect(adapter).not.toHaveProperty("fetchInboundPage");
    expect(adapter).not.toHaveProperty("fetchOutboundPage");
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
