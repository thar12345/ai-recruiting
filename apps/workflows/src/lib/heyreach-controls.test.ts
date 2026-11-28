// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { createHeyReachControls } from "./heyreach-controls";

describe("HeyReach remote negative-control composition", () => {
  const configured = {
    heyReachControlsEnabled: true,
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "12",
  };
  it.each([
    { heyReachControlsEnabled: false },
    { heyReachControlsEnabled: true },
    { heyReachControlsEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachControlsEnabled: true, heyReachWorkspaceId: "12" },
    {
      ...configured,
      heyReachControlsEnabled: false,
      heyReachPreparationEnabled: true,
      sendingReleaseEnabled: true,
    },
  ])("stays disabled without its own gate, key and workspace", (config) => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(createHeyReachControls(config, fetchApi)).toEqual({
      provider: null,
      workspaceId: null,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("exposes only stop, pause and scoped reads without contacting HeyReach", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const runtime = createHeyReachControls(configured, fetchApi);
    expect(runtime.workspaceId).toBe("12");
    expect(Object.keys(runtime.provider ?? {}).sort()).toEqual([
      "pauseCampaign",
      "readCampaign",
      "readCampaignLeadPage",
      "stopLead",
    ]);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
