import { describe, expect, it } from "vitest";

import {
  autonomousSourcingReviewQueueDecidedLimit,
  autonomousSourcingReviewQueueFoundByKinds,
  autonomousSourcingReviewQueueGroupOf,
  autonomousSourcingReviewQueueGroups,
  autonomousSourcingReviewQueueOutcomes,
  autonomousSourcingReviewQueuePageOffsetMaximum,
  autonomousSourcingReviewQueuePageSizeDefault,
  autonomousSourcingReviewQueuePageSizeMaximum,
  autonomousSourcingReviewQueueReadingBases,
  autonomousSourcingReviewQueueSearchScopes,
  autonomousSourcingReviewQueueSignalsPerCard,
  isAutonomousSourcingReviewQueueInGroupOrder,
} from "../src/index.js";

describe("autonomous sourcing review queue", () => {
  it("pins the closed lists and limits", () => {
    expect([...autonomousSourcingReviewQueueGroups]).toEqual([
      "strong",
      "maybe",
      "second_look",
    ]);
    expect([...autonomousSourcingReviewQueueOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
    ]);
    expect([...autonomousSourcingReviewQueueFoundByKinds]).toEqual([
      "role_persona",
      "company_search",
    ]);
    expect([...autonomousSourcingReviewQueueSearchScopes]).toEqual([
      "company",
      "market",
    ]);
    expect([...autonomousSourcingReviewQueueReadingBases]).toEqual([
      "stated",
      "inferred",
    ]);
    expect(autonomousSourcingReviewQueuePageSizeDefault).toBe(25);
    expect(autonomousSourcingReviewQueuePageSizeMaximum).toBe(50);
    expect(autonomousSourcingReviewQueuePageOffsetMaximum).toBe(10_000);
    expect(autonomousSourcingReviewQueueDecidedLimit).toBe(20);
    expect(autonomousSourcingReviewQueueSignalsPerCard).toBe(5);
  });

  it("freezes the lists", () => {
    for (const list of [
      autonomousSourcingReviewQueueGroups,
      autonomousSourcingReviewQueueOutcomes,
      autonomousSourcingReviewQueueFoundByKinds,
      autonomousSourcingReviewQueueSearchScopes,
      autonomousSourcingReviewQueueReadingBases,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it("puts a drawn rejection in the second look group and lists no other rejection", () => {
    expect(
      autonomousSourcingReviewQueueGroupOf({
        rejectSample: false,
        verdict: "strong",
      }),
    ).toBe("strong");
    expect(
      autonomousSourcingReviewQueueGroupOf({
        rejectSample: false,
        verdict: "maybe",
      }),
    ).toBe("maybe");
    expect(
      autonomousSourcingReviewQueueGroupOf({
        rejectSample: true,
        verdict: "no",
      }),
    ).toBe("second_look");
    expect(
      autonomousSourcingReviewQueueGroupOf({
        rejectSample: false,
        verdict: "no",
      }),
    ).toBeNull();
  });

  it("accepts a page only when the group never goes back", () => {
    expect(isAutonomousSourcingReviewQueueInGroupOrder([])).toBe(true);
    expect(
      isAutonomousSourcingReviewQueueInGroupOrder([
        "strong",
        "strong",
        "maybe",
        "second_look",
        "second_look",
      ]),
    ).toBe(true);
    expect(
      isAutonomousSourcingReviewQueueInGroupOrder([
        "second_look",
        "second_look",
      ]),
    ).toBe(true);
    expect(
      isAutonomousSourcingReviewQueueInGroupOrder([
        "strong",
        "maybe",
        "strong",
      ]),
    ).toBe(false);
    expect(
      isAutonomousSourcingReviewQueueInGroupOrder(["second_look", "maybe"]),
    ).toBe(false);
  });
});
