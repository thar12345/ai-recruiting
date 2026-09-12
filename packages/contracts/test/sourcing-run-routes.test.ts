import { describe, expect, it } from "vitest";

import {
  sourcingRunRouteProgressSchema,
  sourcingRunRoutesReadSchema,
} from "../src/index.js";

const route = Object.freeze({
  ordinal: 0,
  childId: "core_ic",
  intent: "Core NYC ICs",
  sort: "company_tenure",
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
  kind: "filtered",
  cohortPlan: null,
  cohort: null,
});

describe("sourcing Run routes read", () => {
  it("accepts contiguous route progress and closed failure outcomes", () => {
    expect(
      sourcingRunRoutesReadSchema.parse({
        schemaVersion: 1,
        outcome: "available",
        sourcingRunId: "00000000-0000-4000-8000-000000000004",
        routes: [route, { ...route, ordinal: 1, childId: "movers" }],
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
});
