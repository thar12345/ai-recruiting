import {
  buildStrategyCrustdataSearchRequest,
  compileStrategyCrustdataFilters,
} from "@provena/application";
import {
  sourcingCrustSearchRequestSchema,
  sourcingCrustSearchResponseEnvelopeSchema,
  sourcingProfessionalProfileSnapshotRecordSchema,
  sourcingProfessionalProfileSnapshotSchema,
  sourcingScoringPolicyV1,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import {
  sourcingCrustSearchCompilerInputFixture,
  sourcingCrustSearchRequestFixture,
  sourcingImportResolutionFixtures,
  sourcingProfessionalProfileFixtures,
  sourcingReceiptConformanceFixtures,
  sourcingScoringArithmeticFixtures,
  sourcingScoringBoundaryFixtures,
} from "../src/sourcing-fixtures.ts";

function tier(score: number): 1 | 2 | 3 {
  if (score >= sourcingScoringPolicyV1.thresholds.tier1Minimum) return 1;
  if (score >= sourcingScoringPolicyV1.thresholds.tier2Minimum) return 2;
  return 3;
}

function arithmetic(
  fixture: (typeof sourcingScoringArithmeticFixtures)[number],
) {
  const denominator = fixture.positives.reduce(
    (sum, criterion) => sum + criterion.magnitude,
    0,
  );
  const knownWeight = fixture.positives.reduce(
    (sum, criterion) =>
      sum + (criterion.outcome === "unknown" ? 0 : criterion.magnitude),
    0,
  );
  const positive = fixture.positives.reduce(
    (sum, criterion) =>
      sum + (100 * criterion.magnitude * criterion.fulfillment) / denominator,
    0,
  );
  const penalty = fixture.penalties.reduce(
    (sum, criterion) =>
      sum +
      sourcingScoringPolicyV1.penaltyMaximumPoints[criterion.magnitude] *
        criterion.severity,
    0,
  );
  const score = Number(
    Math.min(100, Math.max(0, positive - penalty)).toFixed(
      sourcingScoringPolicyV1.decimalPlaces,
    ),
  );
  return { score, coverage: knownWeight / denominator };
}

describe("synthetic sourcing profiles", () => {
  it("covers strong, weak, sparse, correlated, denied and null evidence", () => {
    expect(Object.keys(sourcingProfessionalProfileFixtures)).toEqual([
      "strong",
      "weak",
      "thin",
      "concurrentCurrentRoles",
      "withheldDescriptions",
      "deniedFields",
      "nullPhoto",
    ]);
    Object.values(sourcingProfessionalProfileFixtures).forEach((fixture) => {
      expect(
        sourcingProfessionalProfileSnapshotSchema.safeParse(fixture).success,
      ).toBe(true);
    });
    expect(
      sourcingProfessionalProfileFixtures.concurrentCurrentRoles
        .currentEmployment,
    ).toHaveLength(2);
    expect(
      sourcingProfessionalProfileFixtures.concurrentCurrentRoles
        .collectionEvidence.currentEmployment,
    ).toEqual({ originalCount: 2, retainedCount: 2, truncated: false });
    expect(
      sourcingProfessionalProfileFixtures.withheldDescriptions
        .currentEmployment[0]?.description.availability,
    ).toBe("not_entitled");
    expect(
      sourcingProfessionalProfileFixtures.nullPhoto.photoUrl,
    ).toMatchObject({ availability: "present", value: null });
  });

  it("rejects duplicated evidence IDs instead of making provenance ambiguous", () => {
    const fixture = structuredClone(sourcingProfessionalProfileFixtures.strong);
    fixture.headline.sourceFieldId = fixture.fullName.sourceFieldId;
    expect(
      sourcingProfessionalProfileSnapshotSchema.safeParse(fixture).success,
    ).toBe(false);
  });

  it("binds collection counts and rejects contact-bearing normalized profiles", () => {
    const wrongCount = structuredClone(
      sourcingProfessionalProfileFixtures.strong,
    );
    wrongCount.collectionEvidence.currentEmployment.retainedCount = 0;
    expect(
      sourcingProfessionalProfileSnapshotSchema.safeParse(wrongCount).success,
    ).toBe(false);

    expect(
      sourcingProfessionalProfileSnapshotSchema.safeParse({
        ...sourcingProfessionalProfileFixtures.strong,
        emails: ["synthetic@example.test"],
      }).success,
    ).toBe(false);
  });

  it("keeps observation and checksum metadata outside canonical content", () => {
    expect(
      sourcingProfessionalProfileSnapshotRecordSchema.safeParse({
        contentChecksum: "a".repeat(64),
        observedAt: "2026-09-07T12:00:00.000Z",
        snapshot: sourcingProfessionalProfileFixtures.strong,
      }).success,
    ).toBe(true);
    expect(
      sourcingProfessionalProfileSnapshotRecordSchema.safeParse({
        contentChecksum: "not-a-checksum",
        observedAt: "2026-09-07T12:00:00.000Z",
        snapshot: sourcingProfessionalProfileFixtures.strong,
      }).success,
    ).toBe(false);
  });
});

describe("synthetic scoring policy corpus", () => {
  it("locks exact tier boundaries", () => {
    sourcingScoringBoundaryFixtures.forEach((fixture) => {
      expect(tier(fixture.score)).toBe(fixture.expectedTier);
    });
  });

  it("locks weighted, penalty and unknown arithmetic", () => {
    sourcingScoringArithmeticFixtures.forEach((fixture) => {
      expect(arithmetic(fixture)).toEqual({
        score: fixture.expectedScore,
        coverage: fixture.expectedCoverage,
      });
    });
  });
});

describe("synthetic receipt and import cases", () => {
  it("backs the exact bounded Search request fixture with the real compiler", async () => {
    expect(
      sourcingCrustSearchRequestSchema.safeParse(
        sourcingCrustSearchRequestFixture,
      ).success,
    ).toBe(true);
    expect(sourcingCrustSearchRequestFixture).toMatchObject({
      limit: 300,
      sorts: [
        { field: "metadata.updated_at", order: "desc" },
        { field: "crustdata_person_id", order: "asc" },
      ],
    });
    const compiled = await compileStrategyCrustdataFilters(
      sourcingCrustSearchCompilerInputFixture,
    );
    expect(compiled).toMatchObject({ ok: true });
    if (!compiled.ok) return;
    const prepared = await buildStrategyCrustdataSearchRequest({
      compiled: compiled.value,
      excludedLinkedInProfileUrls: [
        "https://www.linkedin.com/in/synthetic-a5-prior-result",
      ],
      maximumExclusions: 1,
      requestedBatchSize: 300,
    });
    expect(prepared).toMatchObject({ ok: true });
    if (!prepared.ok) return;
    expect(prepared.value.request).toEqual(sourcingCrustSearchRequestFixture);
  });

  it("keeps malformed and duplicate provider evidence explicit", () => {
    expect(
      sourcingCrustSearchResponseEnvelopeSchema.safeParse(
        sourcingReceiptConformanceFixtures.malformedEnvelope,
      ).success,
    ).toBe(false);
    expect(
      sourcingCrustSearchResponseEnvelopeSchema.safeParse(
        sourcingReceiptConformanceFixtures.duplicateProviderId,
      ).success,
    ).toBe(true);
    expect(
      sourcingReceiptConformanceFixtures.mismatchedIdentity
        .expectedProviderPersonId,
    ).not.toBe(
      sourcingReceiptConformanceFixtures.mismatchedIdentity
        .observedProviderPersonId,
    );
  });

  it("distinguishes ambiguity, not-found repair and redaction", () => {
    expect(sourcingImportResolutionFixtures.ambiguous.state).toBe("ambiguous");
    expect(sourcingImportResolutionFixtures.notFoundUrlOnly.state).toBe(
      "needs_information",
    );
    expect(sourcingImportResolutionFixtures.notFoundWithEvidence.state).toBe(
      "not_found_limited_evidence",
    );
    expect(sourcingImportResolutionFixtures.redacted.state).toBe("redacted");
  });
});
