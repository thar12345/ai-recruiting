import { describe, expect, it, vi } from "vitest";

import { unavailableCrustCapabilityDiscovery } from "@provena/application";

import { createWorkflowCrustCapabilityDiscovery } from "./crust-account-discovery";

vi.mock("server-only", () => ({}));

describe("workflows Crust capability discovery composition", () => {
  it("does not construct an adapter or request without configuration", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const discovery = createWorkflowCrustCapabilityDiscovery({}, { fetchApi });

    expect(discovery).toBe(unavailableCrustCapabilityDiscovery);
    expect(
      await discovery.discover({
        correlationId: "synthetic",
        deadline: new Date(),
        tokenLimitRpm: null,
      }),
    ).toEqual({
      outcome: "failed",
      errorCode: "provider_not_configured",
      observedInventory: null,
      creditsRemaining: null,
      receipts: [],
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("constructs inertly and uses the unfiltered free account inventory", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 401 }));
    const discovery = createWorkflowCrustCapabilityDiscovery(
      { crustDataApiKey: "synthetic-crust-key" },
      { fetchApi },
    );

    expect(fetchApi).not.toHaveBeenCalled();
    expect(Object.keys(discovery).sort()).toEqual(["discover", "provider"]);
    expect(
      await discovery.discover({
        correlationId: "synthetic",
        deadline: new Date(Date.now() + 1000),
        tokenLimitRpm: null,
      }),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_authentication_failed",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(fetchApi.mock.calls[0]?.[0]).toBe(
      "https://api.crustdata.com/account/endpoints",
    );
    expect(String(fetchApi.mock.calls[0]?.[0])).not.toContain("?path=");
  });
});
