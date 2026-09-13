import { describe, expect, it } from "vitest";

import {
  sourcingCrustRankedSearchTransportRequestSchema,
  sourcingCrustRouteSortWires,
  sourcingProfessionalSearchProjectionV2,
  sourcingProfileSchemaVersionForSearchRequest,
  sourcingRunRouteProgressSchema,
  sourcingRunRoutesEnvelopeSchema,
  sourcingRunRoutesReadSchema,
  strategyCrustdataGoldenVectorsV3,
} from "../src/index.js";

const route = Object.freeze({
  ordinal: 0,
  childId: "core_ic",
  intent: "Core NYC ICs",
  kind: "filtered",
  sort: "company_tenure",
  query: null,
  share: 50,
  requestedLimit: 150,
  probeTotalCount: 2_966,
  probeObservedAt: "2026-09-12T04:31:07.000+00:00",
  searchState: "calling",
  attemptCount: 1,
  replacementAuthorized: false,
  providerTotalCount: null,
  returnedCount: null,
  ingestionState: null,
  ingestedCount: 0,
  quarantinedCount: 0,
  duplicateAcrossRoutesCount: 0,
  retrievalFitCounts: null,
  cohortPlan: null,
  cohort: null,
  allocation: null,
});

const rankedProgress = Object.freeze({
  ...route,
  ordinal: 1,
  childId: "backend_movers",
  intent: "Backend movers",
  kind: "ranked",
  sort: null,
  query: "Backend engineer distributed systems",
  requestedLimit: 100,
  searchState: "succeeded",
  providerTotalCount: 14_070,
  returnedCount: 3,
  ingestionState: "completed",
  ingestedCount: 3,
  retrievalFitCounts: { strong: 3, possible: 0, weak: 0, unreported: 0 },
});

describe("sourcing Run routes read", () => {
  it("accepts contiguous route progress and closed failure outcomes", () => {
    expect(
      sourcingRunRoutesReadSchema.parse({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: "00000000-0000-4000-8000-000000000004",
        routes: [route, rankedProgress],
      }).outcome,
    ).toBe("available");
    expect(
      sourcingRunRoutesReadSchema.parse({
        schemaVersion: 1,
        outcome: "not_found",
      }),
    ).toEqual({ schemaVersion: 1, outcome: "not_found" });
  });

  it.each([
    ["an empty route list", { routes: [] }],
    [
      "five routes",
      { routes: [0, 1, 2, 3, 4].map((ordinal) => ({ ...route, ordinal })) },
    ],
  ])("refuses %s", (_label, overrides) => {
    expect(
      sourcingRunRoutesReadSchema.safeParse({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: "00000000-0000-4000-8000-000000000004",
        ...overrides,
      }).success,
    ).toBe(false);
  });

  it("reads a company cohort route with its plan and a name-only cohort summary", () => {
    const cohortRoute = {
      ...route,
      kind: "company_cohort",
      cohortPlan: {
        companyLimit: 25,
        employment: "recently_left",
        leftWithinMonths: 12,
      },
      cohort: {
        companies: [{ companyName: "Synthetic Co", headcountTotal: 420 }],
        companyCount: 1,
        outcome: "resolved",
        providerTotalCount: 9,
        refusalCode: null,
      },
    };
    expect(sourcingRunRouteProgressSchema.safeParse(cohortRoute).success).toBe(
      true,
    );
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...cohortRoute,
        cohortPlan: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...route,
        cohort: cohortRoute.cohort,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...cohortRoute,
        cohort: {
          ...cohortRoute.cohort,
          companies: [
            { ...cohortRoute.cohort.companies[0], providerCompanyId: 7 },
          ],
        },
      }).success,
    ).toBe(false);
  });

  it("keeps a share, count and state inside their reviewed bounds", () => {
    expect(
      sourcingRunRouteProgressSchema.safeParse({ ...route, share: 5 }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...route,
        attemptCount: 3,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...route,
        ingestionState: "superseded",
      }).success,
    ).toBe(false);
  });

  it("keeps each route's order, query and fit evidence with its own kind", () => {
    expect(
      sourcingRunRouteProgressSchema.safeParse(rankedProgress).success,
    ).toBe(true);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...rankedProgress,
        sort: "profile_updated",
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...rankedProgress,
        query: null,
      }).success,
    ).toBe(false);
    expect(
      sourcingRunRouteProgressSchema.safeParse({
        ...route,
        retrievalFitCounts: { strong: 1, possible: 0, weak: 0, unreported: 0 },
      }).success,
    ).toBe(false);
  });
});

const vector = strategyCrustdataGoldenVectorsV3.find(
  (candidate) => candidate.id === "nyc_senior_ic",
);
if (vector === undefined) throw new Error("A reviewed wire vector is missing.");
const filters = vector.expected;
const query = "Backend engineer distributed systems";
const rankedRequest = Object.freeze({
  fields: [...sourcingProfessionalSearchProjectionV2, "fit"],
  filters,
  limit: 25,
  mode: "exact",
  search: { mode: "hybrid", query },
});

describe("ranked Search transport", () => {
  it("accepts an exact-pool hybrid request that requests fit", () => {
    expect(
      sourcingCrustRankedSearchTransportRequestSchema.safeParse(rankedRequest)
        .success,
    ).toBe(true);
    expect(sourcingProfileSchemaVersionForSearchRequest(rankedRequest)).toBe(2);
  });

  it.each([
    [
      "a sort beside the query",
      {
        ...rankedRequest,
        sorts: sourcingCrustRouteSortWires.profile_updated,
      },
    ],
    ["more than the fit window", { ...rankedRequest, limit: 101 }],
    [
      "a projection without fit",
      { ...rankedRequest, fields: [...sourcingProfessionalSearchProjectionV2] },
    ],
    ["the managed recall mode", { ...rankedRequest, mode: "managed" }],
    [
      "a semantic-only retrieval mode",
      { ...rankedRequest, search: { mode: "semantic", query } },
    ],
  ])("refuses %s", (_label, request) => {
    expect(
      sourcingCrustRankedSearchTransportRequestSchema.safeParse(request)
        .success,
    ).toBe(false);
  });
});

describe("routes envelope with a ranked route", () => {
  const hash = "a".repeat(64);
  const envelope = {
    schemaVersion: 1,
    requestedBatchSize: 125,
    excludedLinkedInProfileUrls: [],
    routes: [
      {
        ordinal: 0,
        childId: "senior_engineer",
        intent: "Core NYC ICs",
        kind: "filtered",
        cohort: null,
        share: 60,
        sort: "profile_updated",
        limit: 100,
        filterHash: hash,
        request: {
          fields: [...sourcingProfessionalSearchProjectionV2],
          filters,
          limit: 100,
          sorts: sourcingCrustRouteSortWires.profile_updated,
        },
        requestHash: hash,
      },
      {
        ordinal: 1,
        childId: "staff_title",
        intent: "Backend movers",
        kind: "ranked",
        cohort: null,
        share: 40,
        query,
        limit: 25,
        filterHash: hash,
        request: rankedRequest,
        requestHash: hash,
      },
    ],
  };

  it("accepts a ranked route whose request carries its query", () => {
    expect(sourcingRunRoutesEnvelopeSchema.safeParse(envelope).success).toBe(
      true,
    );
  });

  it("refuses a ranked route whose request ranks by another query", () => {
    expect(
      sourcingRunRoutesEnvelopeSchema.safeParse({
        ...envelope,
        routes: [
          envelope.routes[0],
          { ...envelope.routes[1], query: "Staff platform engineer" },
        ],
      }).success,
    ).toBe(false);
  });
});
