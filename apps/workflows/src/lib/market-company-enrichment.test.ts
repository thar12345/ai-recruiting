import { describe, expect, it, vi } from "vitest";

import { unavailableMarketCompanyEnrichment } from "@provena/integrations/crust";

import { createMarketCompanyEnrichment } from "./market-company-enrichment";

vi.mock("server-only", () => ({}));

const context = () =>
  Object.freeze({
    correlationId: "market-company-enrichment-composition-test",
    deadline: new Date(Date.now() + 10_000),
  });

const keys = {
  crustDataApiKey: "synthetic-crust-key",
  exaApiKey: "synthetic-exa-key",
  openAiApiKey: "synthetic-openai-key",
} as const;

describe("workflows market company enrichment composition", () => {
  it("fails closed and calls nothing without the gate, whatever key is set", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const port = createMarketCompanyEnrichment(
      { ...keys, talentIntelligenceEnabled: false },
      { fetchApi },
    );
    expect(port).toBe(unavailableMarketCompanyEnrichment);
    expect(await port.identify("Synthetic Fintech Co", context())).toEqual({
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(await port.fetchEnrichment("900101", context())).toEqual({
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("fails closed without the Crustdata key, whatever the gate", () => {
    expect(
      createMarketCompanyEnrichment(
        {
          exaApiKey: keys.exaApiKey,
          openAiApiKey: keys.openAiApiKey,
          talentIntelligenceEnabled: true,
        },
        { fetchApi: vi.fn<typeof fetch>() },
      ),
    ).toBe(unavailableMarketCompanyEnrichment);
  });

  it("builds nothing until used and sends the three field groups with the key", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            matched_on: "900101",
            match_type: "crustdata_company_id",
            matches: [],
          },
        ]),
        {
          headers: {
            "content-type": "application/json",
            "x-credits-used": "2.000",
          },
        },
      ),
    );
    const port = createMarketCompanyEnrichment(
      { ...keys, talentIntelligenceEnabled: true },
      { fetchApi },
    );
    expect(port).not.toBe(unavailableMarketCompanyEnrichment);
    expect(fetchApi).not.toHaveBeenCalled();
    expect(await port.fetchEnrichment("900101", context())).toEqual({
      creditsUsedMilli: 2_000,
      matched: false,
      outcome: "accepted",
    });
    const [, init] = fetchApi.mock.calls[0]!;
    expect(JSON.parse(String(init?.body))).toEqual({
      crustdata_company_ids: [900_101],
      fields: ["headcount", "funding", "hiring"],
    });
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer synthetic-crust-key",
    });
  });
});
