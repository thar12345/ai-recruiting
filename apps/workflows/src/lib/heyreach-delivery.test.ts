// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  createHeyReachPositiveDelivery,
  heyReachDeliveryObservationProvider,
} from "./heyreach-delivery";

describe("HeyReach positive LinkedIn delivery composition", () => {
  const configured = {
    heyReachDeliveryEnabled: true,
    heyReachApiKey: "synthetic-key",
    heyReachWorkspaceId: "12",
  };
  it.each([
    { heyReachDeliveryEnabled: false },
    { heyReachDeliveryEnabled: true },
    { heyReachDeliveryEnabled: true, heyReachApiKey: "synthetic-key" },
    { heyReachDeliveryEnabled: true, heyReachWorkspaceId: "12" },
    {
      ...configured,
      heyReachDeliveryEnabled: false,
      heyReachControlsEnabled: true,
      heyReachPreparationEnabled: true,
      heyReachManualReplyEnabled: true,
    },
  ])("stays disabled without its own gate, key and workspace", (config) => {
    const fetchApi = vi.fn<typeof fetch>();
    const runtime = createHeyReachPositiveDelivery(config, fetchApi);
    expect(runtime).toEqual({
      provider: null,
      workspaceId: null,
      credentialSha256: null,
    });
    expect(heyReachDeliveryObservationProvider(runtime)).toBeNull();
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("exposes only import, Start and scoped reads without contacting HeyReach", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const runtime = createHeyReachPositiveDelivery(configured, fetchApi);
    expect(runtime.workspaceId).toBe("12");
    expect(Object.keys(runtime.provider ?? {}).sort()).toEqual([
      "addLead",
      "readCampaign",
      "readCampaignLeadPage",
      "readListLead",
      "startCampaign",
    ]);
    expect(
      Object.keys(heyReachDeliveryObservationProvider(runtime) ?? {}).sort(),
    ).toEqual(["readCampaignLeadPage"]);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("binds a digest of the key and never the key itself", () => {
    const runtime = createHeyReachPositiveDelivery(configured, vi.fn());
    expect(runtime.credentialSha256).toBe(
      createHash("sha256").update("synthetic-key").digest("hex"),
    );
    expect(runtime.credentialSha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(runtime)).not.toContain("synthetic-key");
  });
});
