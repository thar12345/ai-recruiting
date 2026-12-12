import { describe, expect, it, vi } from "vitest";

import { unavailableMarketHeadcountHistory } from "@provena/integrations/crust";

import { createMarketHeadcountHistory } from "./market-headcount-history";

vi.mock("server-only", () => ({}));

const context = () =>
  Object.freeze({
    correlationId: "market-headcount-history-composition-test",
    deadline: new Date(Date.now() + 10_000),
  });

describe("workflows market headcount history composition", () => {
  it("fails closed and calls nothing without the Crustdata key", async () => {
    const fetchApi = vi.fn<typeof fetch>();
    const history = createMarketHeadcountHistory({}, { fetchApi });

    expect(history).toBe(unavailableMarketHeadcountHistory);
    expect(await history.identify("Synthetic Fintech Co", context())).toEqual({
      errorCode: "provider_not_configured",
      outcome: "failed",
    });
    expect(await history.fetchHistory("900101", context())).toEqual({
      errorCode: "provider_not_configured",
      outcome: "not_sent",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("builds nothing until used and sends the headcount-only body with the key", async () => {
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
          status: 200,
        },
      ),
    );
    const history = createMarketHeadcountHistory(
      { crustDataApiKey: "synthetic-crust-key" },
      { fetchApi },
    );

    expect(history).not.toBe(unavailableMarketHeadcountHistory);
    expect(fetchApi).not.toHaveBeenCalled();
    expect(await history.fetchHistory("900101", context())).toEqual({
      creditsUsedMilli: 2_000,
      outcome: "accepted",
      points: [],
    });
    const [url, init] = fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.crustdata.com/company/enrich");
    expect(JSON.parse(String(init?.body))).toEqual({
      crustdata_company_ids: [900_101],
      fields: ["headcount"],
    });
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer synthetic-crust-key",
    });
  });
});
