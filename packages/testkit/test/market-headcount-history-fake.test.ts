import { describe, expect, it } from "vitest";

import {
  FakeMarketHeadcountHistory,
  unscriptedMarketHeadcountFetch,
  unscriptedMarketHeadcountIdentify,
} from "../src/market-headcount-history-fake.ts";

const context = Object.freeze({
  correlationId: "market-headcount-history-fake-test",
  deadline: new Date(0),
});

describe("FakeMarketHeadcountHistory", () => {
  it("answers what the scenario scripts and records each call", async () => {
    const candidate = Object.freeze({
      confidence: 0.95,
      crustCompanyId: "900101",
      domain: "syntheticfintech.example",
      industries: Object.freeze(["Financial Services"]),
    });
    const fake = new FakeMarketHeadcountHistory({
      identify: {
        "Synthetic Fintech Co": {
          outcome: "accepted",
          candidates: [candidate],
        },
      },
      fetch: {
        "900101": {
          outcome: "accepted",
          creditsUsedMilli: 2_000,
          points: [{ headcount: 40, observedOn: "2021-07-26" }],
        },
      },
    });
    expect(await fake.identify("Synthetic Fintech Co", context)).toEqual({
      outcome: "accepted",
      candidates: [candidate],
    });
    expect(await fake.fetchHistory("900101", context)).toEqual({
      outcome: "accepted",
      creditsUsedMilli: 2_000,
      points: [{ headcount: 40, observedOn: "2021-07-26" }],
    });
    expect(fake.identifyCalls).toEqual(["Synthetic Fintech Co"]);
    expect(fake.fetchCalls).toEqual(["900101"]);
  });

  it("answers an unscripted company with no candidate and an unscripted id with two credits", async () => {
    const fake = new FakeMarketHeadcountHistory();
    expect(await fake.identify("Synthetic Unknown Co", context)).toBe(
      unscriptedMarketHeadcountIdentify,
    );
    expect(await fake.fetchHistory("900999", context)).toBe(
      unscriptedMarketHeadcountFetch,
    );
    expect(unscriptedMarketHeadcountIdentify).toEqual({
      outcome: "accepted",
      candidates: [],
    });
    expect(unscriptedMarketHeadcountFetch).toEqual({
      outcome: "accepted",
      creditsUsedMilli: 2_000,
      points: [],
    });
    expect(fake.identifyCalls).toEqual(["Synthetic Unknown Co"]);
    expect(fake.fetchCalls).toEqual(["900999"]);
  });
});
