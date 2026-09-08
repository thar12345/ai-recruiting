import { describe, expect, it } from "vitest";

import {
  parseEnrichmentProductFigureOperands,
  parseEnrichmentVendorFigureOperands,
  projectEnrichmentProductFigure,
  projectEnrichmentVendorFigures,
  type EnrichmentProductFigureOperands,
  type EnrichmentVendorFigureOperands,
} from "../src/enrichment-figures.ts";

const product: EnrichmentProductFigureOperands = {
  schemaVersion: 1,
  scope: {
    kind: "campaign",
    campaignId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  },
  publishedCount: 120,
  excludedCount: 20,
  verifiedCount: 72,
  missingHistoryCount: 0,
};

function vendor(
  qualifying = 100,
  hits = Math.min(qualifying, 72),
): EnrichmentVendorFigureOperands {
  return {
    schemaVersion: 1,
    counts: {
      attemptCount: qualifying,
      qualifyingAttemptCount: qualifying,
      verifiedPersonalAttemptCount: hits,
      errorCount: 0,
      ambiguousCount: 0,
      uncertainCount: 0,
      inProgressCount: 0,
      reuseCount: 0,
      noCallFailureCount: 0,
    },
    first100: {
      verifiedCount: hits,
      lockedAt: qualifying >= 100 ? "2026-09-07T10:00:00.000Z" : null,
    },
    latest100: { verifiedCount: hits },
    credits: { knownCredits: qualifying * 1.25, missingCreditCount: 0 },
  };
}

describe("full-scope product figure", () => {
  it("projects the complete supplied numerator, including reuse, after blocked/suppressed exclusions", () => {
    expect(projectEnrichmentProductFigure(product)).toEqual({
      outcome: "available",
      operands: product,
      denominator: 100,
      rate: { outcome: "available", percentage: 72 },
    });
  });

  it("retains batch identity without accepting a different projection scope", () => {
    const batch = {
      ...product,
      scope: {
        kind: "batch",
        campaignId: product.scope.campaignId,
        batchId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      },
    };
    expect(parseEnrichmentProductFigureOperands(batch)).toEqual(batch);
    expect(
      parseEnrichmentProductFigureOperands({
        ...batch,
        scope: {
          ...batch.scope,
          roleId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        },
      }),
    ).toBeNull();
  });

  it("uses a smaller SQL numerator after a completed member's late bounce without rewriting membership totals", () => {
    const bounced = projectEnrichmentProductFigure({
      ...product,
      verifiedCount: 71,
    });
    expect(bounced).toMatchObject({
      outcome: "available",
      denominator: 100,
      rate: { outcome: "available", percentage: 71 },
    });
  });

  it("keeps proven counts but refuses a full rate when historical association is missing", () => {
    expect(
      projectEnrichmentProductFigure({ ...product, missingHistoryCount: 1 }),
    ).toMatchObject({
      outcome: "available",
      operands: { verifiedCount: 72, missingHistoryCount: 1 },
      denominator: 100,
      rate: { outcome: "unavailable", reason: "missing_history" },
    });
  });

  it.each([0, 20])(
    "does not divide an empty denominator with %i excluded members",
    (excludedCount) => {
      expect(
        projectEnrichmentProductFigure({
          ...product,
          publishedCount: excludedCount,
          excludedCount,
          verifiedCount: 0,
        }),
      ).toMatchObject({
        outcome: "available",
        denominator: 0,
        rate: { outcome: "unavailable", reason: "empty_denominator" },
      });
    },
  );

  it.each([
    null,
    { ...product, schemaVersion: 2 },
    { ...product, publishedCount: 50, excludedCount: 0 },
    { ...product, verifiedCount: 101 },
    { ...product, missingHistoryCount: 29 },
    { ...product, excludedCount: 121 },
    { ...product, verifiedCount: 1.5 },
    { ...product, publishedCount: Number.MAX_SAFE_INTEGER + 1 },
    { ...product, missingHistoryCount: -1 },
    { ...product, verifiedCount: NaN },
    { ...product, percentage: 99 },
    {
      ...product,
      scope: {
        ...product.scope,
        campaignId: product.scope.campaignId.toUpperCase(),
      },
    },
  ])("refuses malformed or incoherent product operands %#", (input) => {
    expect(parseEnrichmentProductFigureOperands(input)).toBeNull();
    expect(projectEnrichmentProductFigure(input)).toEqual({
      outcome: "unavailable",
    });
  });
});

describe("vendor cohorts and immutable cost denominator", () => {
  it.each([0, 37, 99, 100, 101])(
    "projects the qualifying boundary %i without selecting a cohort in application",
    (qualifying) => {
      const result = projectEnrichmentVendorFigures(vendor(qualifying));
      if (qualifying === 0) {
        expect(result).toMatchObject({ outcome: "empty" });
        expect(result).not.toHaveProperty("first100");
      } else if (qualifying < 100) {
        expect(result).toMatchObject({
          outcome: "available",
          first100: { outcome: "not_yet", progress: qualifying, target: 100 },
          latest100: { outcome: "not_yet", progress: qualifying, target: 100 },
          first100LockedAt: null,
        });
        if (result.outcome === "available")
          expect(result.first100).not.toHaveProperty("percentage");
      } else {
        expect(result).toMatchObject({
          outcome: "available",
          first100: {
            outcome: "available",
            numerator: 72,
            denominator: 100,
            percentage: 72,
          },
          latest100: {
            outcome: "available",
            numerator: 72,
            denominator: 100,
            percentage: 72,
          },
          first100LockedAt: "2026-09-07T10:00:00.000Z",
        });
      }
    },
  );

  it("keeps first cohort lock time and allows the latest cohort to roll at101", () => {
    const input = vendor(101);
    const result = projectEnrichmentVendorFigures({
      ...input,
      latest100: { verifiedCount: 71 },
    });
    expect(result).toMatchObject({
      first100: { numerator: 72 },
      latest100: { numerator: 71 },
      first100LockedAt: input.first100.lockedAt,
    });
  });

  it("keeps bounce-adjusted numerators separate from immutable verified attempts for credits", () => {
    const input = vendor(200, 144);
    const result = projectEnrichmentVendorFigures({
      ...input,
      first100: { ...input.first100, verifiedCount: 68 },
      latest100: { verifiedCount: 66 },
      credits: { knownCredits: 168, missingCreditCount: 0 },
    });
    expect(result).toMatchObject({
      first100: { numerator: 68, denominator: 100 },
      latest100: { numerator: 66, denominator: 100 },
      creditsPerVerifiedEmail: {
        knownCredits: 168,
        verifiedPersonalAttemptCount: 144,
        ratio: 168 / 144,
        complete: true,
      },
    });
  });

  it.each([
    { qualifying: 100, firstHits: 72, latestHits: 72, minimumVerified: 72 },
    { qualifying: 101, firstHits: 100, latestHits: 100, minimumVerified: 101 },
    { qualifying: 150, firstHits: 80, latestHits: 80, minimumVerified: 110 },
    { qualifying: 200, firstHits: 68, latestHits: 66, minimumVerified: 134 },
  ])(
    "requires enough immutable verified attempts for the cohort union at$qualifying",
    ({ qualifying, firstHits, latestHits, minimumVerified }) => {
      const input = vendor(qualifying, minimumVerified);
      const coherent = {
        ...input,
        first100: { ...input.first100, verifiedCount: firstHits },
        latest100: { verifiedCount: latestHits },
      };
      expect(parseEnrichmentVendorFigureOperands(coherent)).toEqual(coherent);
      expect(
        parseEnrichmentVendorFigureOperands({
          ...coherent,
          counts: {
            ...coherent.counts,
            verifiedPersonalAttemptCount: minimumVerified - 1,
          },
        }),
      ).toBeNull();
    },
  );

  it("includes observed error/ambiguity credits while excluding those and uncertain attempts from rates", () => {
    const input = vendor();
    const result = projectEnrichmentVendorFigures({
      ...input,
      counts: {
        ...input.counts,
        attemptCount: 108,
        errorCount: 3,
        ambiguousCount: 1,
        uncertainCount: 2,
        inProgressCount: 2,
        reuseCount: 4,
        noCallFailureCount: 5,
      },
      credits: { knownCredits: 205.75, missingCreditCount: 2 },
    });
    expect(result).toMatchObject({
      first100: { numerator: 72, denominator: 100 },
      counts: {
        errorCount: 3,
        ambiguousCount: 1,
        uncertainCount: 2,
        inProgressCount: 2,
        reuseCount: 4,
        noCallFailureCount: 5,
      },
      creditsPerVerifiedEmail: {
        knownCredits: 205.75,
        missingCreditCount: 2,
        verifiedPersonalAttemptCount: 72,
        ratio: 205.75 / 72,
        complete: false,
      },
    });
  });

  it("unknown credits remain incomplete even when the known fraction is zero", () => {
    const input = vendor(37, 28);
    expect(
      projectEnrichmentVendorFigures({
        ...input,
        credits: { knownCredits: 0, missingCreditCount: 37 },
      }),
    ).toMatchObject({
      creditsPerVerifiedEmail: {
        knownCredits: 0,
        missingCreditCount: 37,
        ratio: 0,
        complete: false,
      },
    });
  });

  it("zero verified attempts has no cost ratio, including paid true misses", () => {
    expect(projectEnrichmentVendorFigures(vendor(37, 0))).toMatchObject({
      creditsPerVerifiedEmail: {
        knownCredits: 46.25,
        verifiedPersonalAttemptCount: 0,
        ratio: null,
        complete: true,
      },
    });
  });

  it("does not fabricate attempts from reuse or no-call work failures", () => {
    const input = vendor(0, 0);
    const counts = { ...input.counts, reuseCount: 4, noCallFailureCount: 5 };
    expect(projectEnrichmentVendorFigures({ ...input, counts })).toEqual({
      outcome: "empty",
      counts,
    });
  });

  it("returns defensive operand copies without retaining mutable nested caller objects", () => {
    const input = vendor();
    const parsed = parseEnrichmentVendorFigureOperands(input);
    expect(parsed).toEqual(input);
    expect(parsed?.counts).not.toBe(input.counts);
    expect(parsed?.first100).not.toBe(input.first100);
    expect(Object.isFrozen(parsed?.credits)).toBe(true);
  });
});

describe("vendor aggregate boundary", () => {
  const input = vendor();
  it.each([
    null,
    [],
    { ...input, schemaVersion: 2 },
    { ...input, threshold: 70 },
    { ...input, counts: { ...input.counts, attemptCount: 99 } },
    { ...input, counts: { ...input.counts, errorCount: 1 } },
    {
      ...input,
      counts: { ...input.counts, verifiedPersonalAttemptCount: 101 },
    },
    { ...input, counts: { ...input.counts, qualifyingAttemptCount: 99.5 } },
    { ...input, counts: { ...input.counts, reuseCount: -1 } },
    {
      ...input,
      counts: {
        ...input.counts,
        attemptCount: Number.MAX_SAFE_INTEGER,
        qualifyingAttemptCount: Number.MAX_SAFE_INTEGER,
        errorCount: 1,
      },
    },
    { ...input, first100: { verifiedCount: 72, lockedAt: null } },
    {
      ...input,
      first100: { verifiedCount: 72, lockedAt: "2026-02-30T10:00:00.000Z" },
    },
    { ...input, first100: { ...input.first100, verifiedCount: 73 } },
    { ...input, latest100: { verifiedCount: 71 } },
    {
      ...vendor(99),
      first100: { verifiedCount: 72, lockedAt: input.first100.lockedAt },
    },
    { ...vendor(101), latest100: { verifiedCount: 70 } },
    { ...input, first100: { ...input.first100, verifiedCount: -1 } },
    { ...input, credits: { knownCredits: 0, missingCreditCount: 101 } },
    { ...input, credits: { knownCredits: 1, missingCreditCount: 100 } },
    { ...input, credits: { knownCredits: null, missingCreditCount: 100 } },
    { ...input, credits: { knownCredits: -1, missingCreditCount: 0 } },
    { ...input, credits: { knownCredits: Infinity, missingCreditCount: 0 } },
    {
      ...input,
      credits: {
        knownCredits: Number.MAX_SAFE_INTEGER + 1,
        missingCreditCount: 0,
      },
    },
    {
      ...input,
      credits: { knownCredits: 125, missingCreditCount: 0, currency: "USD" },
    },
  ])("refuses malformed or impossible operands %#", (value) => {
    expect(parseEnrichmentVendorFigureOperands(value)).toBeNull();
    expect(projectEnrichmentVendorFigures(value)).toEqual({
      outcome: "unavailable",
    });
  });
});
