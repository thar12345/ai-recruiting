import { describe, expect, it, vi } from "vitest";

import { unavailableRoleTalentSample } from "@provena/integrations/crust";

import { createRoleTalentSample } from "./role-talent-study";

vi.mock("server-only", () => ({}));

const context = () =>
  Object.freeze({
    correlationId: "role-talent-study-composition-test",
    deadline: new Date(Date.now() + 10_000),
  });

const request = {
  crustCompanyIds: ["9003001"],
  functionLabel: "Sales",
  limit: 30,
  seniorityLabels: ["Senior"],
};

const keys = {
  crustDataApiKey: "synthetic-crust-key",
  exaApiKey: "synthetic-exa-key",
  openAiApiKey: "synthetic-openai-key",
} as const;

describe("workflows role talent sample composition", () => {
  it("fails closed and calls nothing without the gate, whatever key is set", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const port = createRoleTalentSample(
      { ...keys, talentIntelligenceEnabled: false },
      { fetchApi },
    );
    expect(port).toBe(unavailableRoleTalentSample);
    expect(await port.sample(request, context())).toEqual({
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("fails closed without the Crustdata key, whatever the gate", () => {
    expect(
      createRoleTalentSample(
        {
          exaApiKey: keys.exaApiKey,
          openAiApiKey: keys.openAiApiKey,
          talentIntelligenceEnabled: true,
        },
        { fetchApi: vi.fn<typeof fetch>() },
      ),
    ).toBe(unavailableRoleTalentSample);
  });

  it("builds nothing until used and sends one search with the key", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ profiles: [], total_count: 0 }), {
        headers: {
          "content-type": "application/json",
          "x-credits-used": "0.000",
        },
      }),
    );
    const port = createRoleTalentSample(
      { ...keys, talentIntelligenceEnabled: true },
      { fetchApi },
    );
    expect(port).not.toBe(unavailableRoleTalentSample);
    expect(fetchApi).not.toHaveBeenCalled();
    expect(await port.sample(request, context())).toMatchObject({
      droppedRows: 0,
      outcome: "accepted",
      poolEstimate: 0,
      profiles: [],
    });
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.crustdata.com/person/search");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer synthetic-crust-key",
    });
  });
});
