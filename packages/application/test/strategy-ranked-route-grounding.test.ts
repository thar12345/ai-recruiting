import { describe, expect, it } from "vitest";

import { strategyCrustdataGoldenVectorsV3 } from "@provena/contracts";

import { strategyRankedRoutesWithUngroundedQueries } from "../src/strategy-ranked-route-grounding.ts";

const vector = strategyCrustdataGoldenVectorsV3.find(
  (candidate) => candidate.id === "nyc_senior_ic",
);
if (!vector) throw new Error("Expected the NYC senior IC Filters V3 vector");

type Filters = Parameters<typeof strategyRankedRoutesWithUngroundedQueries>[0];

function rankedFilters(query: string, intent = "Staff backend engineers") {
  return Object.freeze({
    ...vector!.input.filters,
    routes: [
      {
        childId: "senior_engineer",
        intent: "Core NYC ICs",
        kind: "filtered",
        share: 70,
        sort: "profile_updated",
      },
      {
        childId: "staff_title",
        intent,
        kind: "ranked",
        query,
        share: 30,
      },
    ],
  }) as Filters;
}

const sources = [
  "Staff Software Engineer",
  "Owns a backend distributed system end to end.",
];

describe("ranked route query grounding", () => {
  it("accepts a query whose every term a Brain source or filter literal carries", () => {
    expect(
      strategyRankedRoutesWithUngroundedQueries(
        rankedFilters("Staff Software Engineer backend distributed systems"),
        sources,
      ),
    ).toEqual([]);
  });

  it("names the ranked route whose query invents a term", () => {
    expect(
      strategyRankedRoutesWithUngroundedQueries(
        rankedFilters("Staff Software Engineer quantum chemistry"),
        sources,
      ),
    ).toEqual(["staff_title"]);
  });

  it("never lets a route intent ground its own query", () => {
    expect(
      strategyRankedRoutesWithUngroundedQueries(
        rankedFilters(
          "Staff Software Engineer quantum chemistry",
          "Quantum chemistry engineers",
        ),
        sources,
      ),
    ).toEqual(["staff_title"]);
  });

  it("ignores filtered routes and Filters without routes", () => {
    expect(
      strategyRankedRoutesWithUngroundedQueries(
        vector.input.filters as Filters,
        [],
      ),
    ).toEqual([]);
  });
});
