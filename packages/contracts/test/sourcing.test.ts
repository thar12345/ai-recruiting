import { describe, expect, it } from "vitest";

import {
  sourcingCriterionAssessmentContractSchema,
  sourcingCrustResponseAliasManifestV1,
  sourcingCrustSearchRequestSchema,
  sourcingCrustSearchTransportRequestSchema,
  sourcingCrustSearchResponseEnvelopeSchema,
  sourcingProfessionalSearchProjectionV1,
  sourcingProfileCanonicalizationV1,
  sourcingRunPolicyV1,
  sourcingScoringPolicyV1,
  strategyCrustdataGoldenVectors,
} from "../src/index.ts";

function request() {
  const filters = strategyCrustdataGoldenVectors[0]?.expected;
  if (!filters) throw new Error("Expected a Strategy conformance vector");
  return {
    filters,
    fields: [...sourcingProfessionalSearchProjectionV1],
    limit: 300,
    sorts: [{ field: "crustdata_person_id", order: "asc" }],
    post_processing: {
      exclude_profiles: ["https://www.linkedin.com/in/synthetic-a5-exclusion"],
    },
  };
}

describe("A5 sourcing request contract", () => {
  it.each([100, 300, 499, 500])(
    "accepts the exact indexed request at limit %i",
    (limit) => {
      expect(
        sourcingCrustSearchRequestSchema.parse({ ...request(), limit }),
      ).toEqual({ ...request(), limit });
    },
  );

  it.each([1, 2, 5, 99])(
    "supports bounded transport limit %i without permitting a product Run",
    (limit) => {
      expect(
        sourcingCrustSearchTransportRequestSchema.safeParse({
          ...request(),
          limit,
        }).success,
      ).toBe(true);
      expect(
        sourcingCrustSearchRequestSchema.safeParse({ ...request(), limit })
          .success,
      ).toBe(false);
    },
  );

  it("pins one request, local pagination and bounded history", () => {
    expect(sourcingRunPolicyV1).toMatchObject({
      requestedBatchSize: { default: 300, minimum: 100, maximum: 500 },
      retrieval: {
        indexedSearchRequests: 1,
        automaticCursorRequests: 0,
        automaticBackfillRequests: 0,
      },
      exclusions: {
        excludeByName: false,
        provenaIdentityMaximum: 5_000,
        providerMaximum: "requires_fresh_capability_evidence",
      },
      searchCost: {
        milliCreditsPerReturnedProfile: 30,
        automaticReplacementRequests: 0,
      },
    });
  });

  it.each([
    { ...request(), limit: 99 },
    { ...request(), limit: 501 },
    { ...request(), cursor: "must-not-auto-page" },
    { ...request(), search: { query: "rank profiles" } },
    { ...request(), fields: [...request().fields, "contact"] },
    { ...request(), fields: [...request().fields].reverse() },
    {
      ...request(),
      post_processing: { exclude_names: ["Synthetic Person"] },
    },
    {
      ...request(),
      sorts: [{ field: "professional_network.followers", order: "desc" }],
    },
  ])("refuses a widened or implicit request %#", (input) => {
    expect(sourcingCrustSearchRequestSchema.safeParse(input).success).toBe(
      false,
    );
  });

  it("bounds the receipt envelope and keeps cursor truth", () => {
    expect(
      sourcingCrustSearchResponseEnvelopeSchema.parse({
        profiles: [{ synthetic: true }],
        total_count: 2,
        next_cursor: "synthetic-next-page",
      }),
    ).toMatchObject({ total_count: 2, next_cursor: "synthetic-next-page" });
    expect(
      sourcingCrustSearchResponseEnvelopeSchema.safeParse({
        profiles: Array.from({ length: 501 }, () => ({})),
        total_count: 501,
        next_cursor: null,
      }).success,
    ).toBe(false);
  });

  it("tolerates additive receipt metadata and pins asymmetric aliases", () => {
    expect(
      sourcingCrustSearchResponseEnvelopeSchema.parse({
        profiles: [],
        future_additive_metadata: { synthetic: true },
      }),
    ).toMatchObject({ profiles: [] });
    expect(sourcingCrustResponseAliasManifestV1.employment).toEqual({
      positionId: "position_id",
      filterCompanyProviderId: "company_id",
      returnedCompanyProviderId: "crustdata_company_id",
      filterCompanyName: "company_name",
      returnedCompanyName: "name",
      filterCompanyDomain: "company_website_domain",
      returnedCompanyWebsite: "company_website",
    });
    expect(sourcingProfileCanonicalizationV1).toMatchObject({
      checksumAlgorithm: "sha256",
      checksumInput:
        "canonical_normalized_snapshot_json_without_record_metadata",
      stringNormalization: "trim_stable_nfc",
    });
  });
});

describe("A5 scoring output contract", () => {
  it("pins code-owned thresholds, penalties and limited-evidence behavior", () => {
    expect(sourcingScoringPolicyV1).toMatchObject({
      decimalPlaces: 4,
      penaltyMaximumPoints: { 1: 10, 2: 25, 3: 50 },
      thresholds: { tier1Minimum: 80, tier2Minimum: 50 },
      unknownPositiveContribution: 0,
      unknownPenaltyDeduction: 0,
      limitedEvidence: {
        allUnknownRequiresManualReview: true,
        hiddenByTier3Collapse: false,
      },
    });
  });

  it("accepts supported assessments and refuses model-owned arithmetic", () => {
    expect(
      sourcingCriterionAssessmentContractSchema.safeParse({
        criterionId: "outbound_motion",
        effect: "positive",
        magnitude: 3,
        outcome: "matched",
        fulfillment: 0.75,
        severity: 0,
        explanation: "The profile explicitly describes outbound work.",
        evidenceFieldIds: ["employment.current.0.description"],
      }).success,
    ).toBe(true);
    expect(
      sourcingCriterionAssessmentContractSchema.safeParse({
        criterionId: "outbound_motion",
        effect: "positive",
        magnitude: 3,
        outcome: "unknown",
        fulfillment: 1,
        severity: 0,
        explanation: "No description is available.",
        evidenceFieldIds: [],
        score: 100,
        tier: 1,
      }).success,
    ).toBe(false);
  });
});
