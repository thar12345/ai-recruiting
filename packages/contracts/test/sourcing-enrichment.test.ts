import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  admitSourcingEnrichmentCallResultSchema,
  sourcingDevPlatformEvidenceValueSchema,
  sourcingEnrichmentPolicyV1,
  sourcingEnrichmentRunCeilingMilliCreditsV1,
  sourcingEnrichmentStage2ScoringCeilingMilliUsdV1,
  sourcingProfessionalProfileSnapshotV2Schema,
} from "../src/index.ts";

describe("Stage-2 enrichment policy contract", () => {
  it("hashes to the checksum the seeded database policy row stores", () => {
    // The stage-2 scoring reservation is read from the pinned scoring policy,
    // so it is not part of the stored enrichment policy content.
    const canonical = JSON.stringify(
      Object.fromEntries(
        Object.entries(sourcingEnrichmentPolicyV1)
          .filter(
            ([key]) => key !== "stage2ScoringReservationMilliUsdPerResult",
          )
          .sort(([left], [right]) => (left < right ? -1 : 1)),
      ),
    );
    expect(createHash("sha256").update(canonical).digest("hex")).toBe(
      "98823a16639b45bf0928711d2d9585d66221d1fe39ea04fdc77f7082ae020852",
    );
  });

  it("pins the Run ceilings the new Run defaults carry", () => {
    expect(sourcingEnrichmentRunCeilingMilliCreditsV1).toBe(120_000);
    expect(sourcingEnrichmentStage2ScoringCeilingMilliUsdV1).toBe(10_560);
  });

  it("refuses a reservation that is not the phase price", () => {
    const admission = {
      attemptId: "77000000-0000-4000-8000-000000000101",
      claimToken: "77000000-0000-4000-8000-000000000102",
      expectedProviderPersonId: 4242,
      generation: 1,
      leaseExpiresAt: "2026-09-12T12:02:00.000Z",
      maxCreditsMilli: 1000,
      outcome: "calling",
      phase: "profile",
      profileUrl: "https://www.linkedin.com/in/synthetic-candidate",
      requestHash: "a".repeat(64),
      schemaVersion: 1,
      workItemId: "77000000-0000-4000-8000-000000000103",
    };
    expect(
      admitSourcingEnrichmentCallResultSchema.safeParse(admission).success,
    ).toBe(true);
    expect(
      admitSourcingEnrichmentCallResultSchema.safeParse({
        ...admission,
        phase: "dev_platform",
      }).success,
    ).toBe(false);
    expect(
      admitSourcingEnrichmentCallResultSchema.safeParse({
        ...admission,
        profileUrl: "https://example.com/in/synthetic-candidate",
      }).success,
    ).toBe(false);
  });

  it("keeps GitHub evidence bounded and closed", () => {
    const value = {
      lastPushedOn: "2026-08-30",
      maximumRepositoryStars: 40,
      platform: "github",
      primaryLanguages: ["Go", "TypeScript"],
      repositoryCount: 12,
      topRepositories: [
        {
          description: "Event sourcing toolkit",
          language: "Go",
          stars: 40,
          topics: ["kafka"],
        },
      ],
      totalStars: 55,
    };
    expect(
      sourcingDevPlatformEvidenceValueSchema.safeParse(value).success,
    ).toBe(true);
    expect(
      sourcingDevPlatformEvidenceValueSchema.safeParse({
        ...value,
        username: "x",
      }).success,
    ).toBe(false);
    expect(
      sourcingDevPlatformEvidenceValueSchema.safeParse({
        ...value,
        primaryLanguages: ["a", "b", "c", "d", "e", "f"],
      }).success,
    ).toBe(false);
  });

  it("admits GitHub evidence only on a profile-enrich snapshot", () => {
    const evidence = (sourceFieldId: string) => ({
      availability: "absent" as const,
      sourceFieldId,
      truncation: null,
      value: null,
    });
    const snapshot = {
      schemaVersion: 2,
      apiVersion: "2025-11-01",
      evidenceScope: "profile_enrich",
      providerPersonId: evidence("basic_profile.crustdata_person_id"),
      professionalNetworkProfileUrl: evidence("social_handles.profile_url"),
      fullName: evidence("basic_profile.name"),
      firstName: evidence("basic_profile.first_name"),
      lastName: evidence("basic_profile.last_name"),
      headline: evidence("basic_profile.headline"),
      profileSummary: evidence("basic_profile.summary"),
      photoUrl: evidence("professional_network.profile_picture_permalink"),
      location: {
        raw: evidence("basic_profile.location_raw"),
        city: evidence("basic_profile.location_city"),
        region: evidence("basic_profile.location_region"),
        country: evidence("basic_profile.location_country"),
      },
      currentEmployment: [],
      pastEmployment: [],
      education: [],
      collectionEvidence: {
        currentEmployment: {
          originalCount: 0,
          retainedCount: 0,
          truncated: false,
        },
        pastEmployment: {
          originalCount: 0,
          retainedCount: 0,
          truncated: false,
        },
        education: { originalCount: 0, retainedCount: 0, truncated: false },
      },
      skills: evidence("basic_profile.skills"),
      honors: evidence("basic_profile.honors"),
      certifications: evidence("basic_profile.certifications"),
      profileUpdatedAt: evidence("basic_profile.profile_updated_at"),
      profileRanking: evidence("basic_profile.profile_ranking"),
      normalizedTitle: evidence("basic_profile.normalized_title"),
      devPlatform: evidence("basic_profile.dev_platform"),
    };
    expect(
      sourcingProfessionalProfileSnapshotV2Schema.safeParse(snapshot).success,
    ).toBe(true);
    expect(
      sourcingProfessionalProfileSnapshotV2Schema.safeParse({
        ...snapshot,
        evidenceScope: "search",
      }).success,
    ).toBe(false);
  });
});
