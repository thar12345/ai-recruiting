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

  it("constructs the narrow adapter when gate and key are both present", () => {
    const fetchApi = vi.fn();
    expect(
      createSendingCampaign(
        {
          instantlyApiKey: "synthetic-key",
          snd06InactiveCampaignEnabled: true,
        },
        { fetchApi },
      ),
    ).not.toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
