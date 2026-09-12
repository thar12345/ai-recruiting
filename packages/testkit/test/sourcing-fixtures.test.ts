import {
  buildStrategyCrustdataSearchRequest,
  compileStrategyCrustdataFilters,
} from "@provena/application";
import {
  sourcingCrustSearchRequestSchema,
  sourcingCrustSearchResponseEnvelopeSchema,
  sourcingProfessionalProfileSnapshotRecordSchema,
  sourcingProfessionalProfileSnapshotSchema,
  sourcingProfessionalProfileSnapshotV2Schema,
  sourcingScoringPolicyV1,
  sourcingScoringPolicyV2,
  sourcingStoredProfessionalProfileSnapshotSchema,
} from "@provena/contracts";
import {
  classifyStrategyCriterionEvidence,
  tierForSourcingScore,
  tierForSourcingScoreV2,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  sourcingCrustSearchCompilerInputFixture,
  sourcingCrustSearchRequestFixture,
  sourcingEngineerProfileV2Fixture,
  sourcingImportResolutionFixtures,
  sourcingProfessionalProfileFixtures,
  sourcingProfessionalProfileV2Fixtures,
  sourcingReceiptConformanceFixtures,
  sourcingScoringArithmeticFixtures,
  sourcingScoringBoundaryFixtures,
  sourcingScoringPolicyV2ArithmeticFixtures,
  sourcingStringAiCriterionEvidenceFixture,
} from "../src/sourcing-fixtures.ts";

describe("scorer prompt v3 canary engineer fixture", () => {
  it("is a valid snapshot v2 with structured facts and withheld prose", () => {
    const parsed = sourcingProfessionalProfileSnapshotV2Schema.safeParse(
      sourcingEngineerProfileV2Fixture,
    );
    expect(parsed.success).toBe(true);
    expect(sourcingEngineerProfileV2Fixture.location.city.value).toBe(
      "New York",
    );
    expect(
      sourcingEngineerProfileV2Fixture.currentEmployment[0]?.seniorityLevel
        .value,
    ).toBe("Senior");
    expect(
      sourcingEngineerProfileV2Fixture.currentEmployment[0]?.startDate.value,
    ).toEqual({ precision: "month", value: "2023-04" });
    expect(sourcingEngineerProfileV2Fixture.profileSummary.availability).toBe(
      "not_entitled",
    );
    expect(
      sourcingEngineerProfileV2Fixture.currentEmployment[0]?.description
        .availability,
    ).toBe("not_entitled");
  });
});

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

describe("synthetic scoring policy v2 corpus", () => {
  it("excludes unresolvable positives from the denominator and floors tiers by coverage", () => {
    sourcingScoringPolicyV2ArithmeticFixtures.forEach((fixture) => {
      const denominator = fixture.positives.reduce(
        (sum, criterion) =>
          sum + (criterion.resolvable ? criterion.magnitude : 0),
        0,
      );
      const unresolvableWeight = fixture.positives.reduce(
        (sum, criterion) =>
          sum + (criterion.resolvable ? 0 : criterion.magnitude),
        0,
      );
      const knownWeight = fixture.positives.reduce(
        (sum, criterion) =>
          sum + (criterion.outcome === "unknown" ? 0 : criterion.magnitude),
        0,
      );
      const score =
        denominator === 0
          ? 0
          : fixture.positives.reduce(
              (sum, criterion) =>
                sum +
                (criterion.resolvable
                  ? (100 * criterion.magnitude * criterion.fulfillment) /
                    denominator
                  : 0),
              0,
            );
      const coverage = knownWeight / (denominator + unresolvableWeight);
      const scoreText = score.toFixed(sourcingScoringPolicyV2.decimalPlaces);
      const coverageText = coverage.toFixed(4);
      const tier = tierForSourcingScoreV2(scoreText, coverageText);
      expect({
        coverage,
        needsEnrichedEvidence:
          denominator === 0 ||
          (tier ?? 0) > (tierForSourcingScore(scoreText) ?? 0),
        score,
        tier,
        unresolvableWeight,
      }).toEqual({
        coverage: fixture.expectedCoverage,
        needsEnrichedEvidence: fixture.expectedNeedsEnrichedEvidence,
        score: fixture.expectedScore,
        tier: fixture.expectedTier,
        unresolvableWeight: fixture.expectedUnresolvableWeight,
      });
    });
  });

  it("classifies the String AI criteria as four resolvable on Search and eleven prose", () => {
    expect(sourcingStringAiCriterionEvidenceFixture).toHaveLength(15);
    for (const criterion of sourcingStringAiCriterionEvidenceFixture) {
      expect(
        classifyStrategyCriterionEvidence(
          criterion,
          "strategy-criterion-evidence-v1",
        ),
      ).toEqual(criterion.expected);
      expect(classifyStrategyCriterionEvidence(criterion)).toEqual(
        "expectedV2" in criterion ? criterion.expectedV2 : criterion.expected,
      );
    }
    const resolvable = sourcingStringAiCriterionEvidenceFixture.filter(
      (criterion) => criterion.expected.resolvableOnSearch,
    );
    expect(resolvable.map((criterion) => criterion.id)).toEqual([
      "nyc_area_or_relocation_fit",
      "senior_software_engineer_title",
      "founder_or_executive_title",
      "people_management_track",
    ]);
  });

  it("keeps snapshot v2 fixtures readable while the v1 schema refuses them", () => {
    Object.values(sourcingProfessionalProfileV2Fixtures).forEach((fixture) => {
      expect(
        sourcingProfessionalProfileSnapshotV2Schema.safeParse(fixture).success,
      ).toBe(true);
      expect(
        sourcingStoredProfessionalProfileSnapshotSchema.safeParse(fixture)
          .success,
      ).toBe(true);
      expect(
        sourcingProfessionalProfileSnapshotSchema.safeParse(fixture).success,
      ).toBe(false);
    });
    expect(
      sourcingStoredProfessionalProfileSnapshotSchema.safeParse(
        sourcingProfessionalProfileFixtures.strong,
      ).success,
    ).toBe(true);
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
