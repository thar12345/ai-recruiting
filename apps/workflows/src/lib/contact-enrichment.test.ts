import { describe, expect, it, vi } from "vitest";
import { unavailableContactEnrichmentDiscovery } from "@provena/application";
import { createContactEnrichmentDiscovery } from "./contact-enrichment";

vi.mock("server-only", () => ({}));

describe("workflows account-discovery composition", () => {
  it("does not construct an adapter or request without configuration", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const discovery = createContactEnrichmentDiscovery({}, { fetchApi });
    expect(discovery).toBe(unavailableContactEnrichmentDiscovery);
    expect(
      await discovery.discover({
        correlationId: "synthetic",
        deadline: new Date(),
      }),
    ).toEqual({
      outcome: "failed",
      errorCode: "provider_not_configured",
      observedAccess: null,
      creditsRemaining: null,
      receipts: [],
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("constructs without network and exposes only discovery", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 401 }));
    const discovery = createContactEnrichmentDiscovery(
      { crustDataApiKey: "synthetic-crust-key" },
      { fetchApi },
    );
    expect(fetchApi).not.toHaveBeenCalled();
    expect(Object.keys(discovery).sort()).toEqual(["discover", "provider"]);
    expect(
      await discovery.discover({
        correlationId: "synthetic",
        deadline: new Date(Date.now() + 1000),
      }),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_authentication_failed",
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
});
