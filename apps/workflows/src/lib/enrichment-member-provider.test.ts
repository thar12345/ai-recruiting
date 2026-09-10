import { describe, expect, it, vi } from "vitest";
import { unavailableContactEnrichment } from "@provena/application";
import { createEnrichmentMemberProvider } from "./enrichment-member-provider";

vi.mock("server-only", () => ({}));

describe("member enrichment provider composition", () => {
  it("keeps missing configuration unavailable without constructing or calling a provider", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const provider = createEnrichmentMemberProvider(
      { contactEnrichmentEnabled: false },
      { fetchApi },
    );
    expect(provider).toBe(unavailableContactEnrichment);
    expect(
      await provider.enrich(
        { profileUrl: "https://www.linkedin.com/in/synthetic-member" },
        { correlationId: "synthetic", deadline: new Date() },
      ),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_not_configured",
      dispatched: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("keeps a configured key unavailable while the paid execution gate is off", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const provider = createEnrichmentMemberProvider(
      {
        contactEnrichmentEnabled: false,
        crustDataApiKey: "synthetic-crust-key",
      },
      { fetchApi },
    );

    expect(provider).toBe(unavailableContactEnrichment);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("keeps an enabled gate unavailable without the provider key", () => {
    const fetchApi = vi.fn<typeof fetch>();
    const provider = createEnrichmentMemberProvider(
      { contactEnrichmentEnabled: true },
      { fetchApi },
    );

    expect(provider).toBe(unavailableContactEnrichment);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("constructs inertly and makes only the requested bounded member call", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(null, { status: 401 }));
    const provider = createEnrichmentMemberProvider(
      {
        contactEnrichmentEnabled: true,
        crustDataApiKey: "synthetic-crust-key",
      },
      { fetchApi },
    );
    expect(fetchApi).not.toHaveBeenCalled();
    expect(Object.keys(provider).sort()).toEqual(["enrich", "provider"]);
    expect(
      await provider.enrich(
        { profileUrl: "https://www.linkedin.com/in/synthetic-member" },
        { correlationId: "synthetic", deadline: new Date(Date.now() + 1000) },
      ),
    ).toMatchObject({
      outcome: "failed",
      errorCode: "provider_authentication_failed",
      dispatched: true,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
});
