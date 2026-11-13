import { describe, expect, it } from "vitest";

import {
  sourcingRunBatchSizeSchema,
  sourcingRunDefaultCreditCapMilli,
  sourcingRunFailFunctionCodes,
  sourcingRunFailureCodes,
  sourcingRunLinkedInUrlPattern,
  sourcingRunMaximumCreditCapMilli,
  sourcingRunMinimumCreditCapMilli,
  sourcingRunNormalizedRowSchema,
  sourcingRunRequestRefusalCodes,
  sourcingRunScoredRowSchema,
  sourcingProfileV3Schema,
} from "../src/index.js";

const checksum =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

function baseRow(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    contentChecksum: checksum,
    currentCompanyName: "Ramp",
    currentTitle: "Founding Account Executive",
    firstName: "Jane",
    fullName: "Jane Doe",
    headline: "Sales @ Ramp",
    lastName: "Doe",
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    photoUrl: null,
    profileJson: { headline: "Sales @ Ramp" },
    providerPersonId: "crust-123",
    providerRank: 1,
    ...overrides,
  };
}

describe("sourcing run normalized row contract", () => {
  it("accepts a fully populated row", () => {
    expect(sourcingRunNormalizedRowSchema.safeParse(baseRow()).success).toBe(
      true,
    );
  });

  it("accepts a row with only a LinkedIn identity", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ providerPersonId: null }),
    );
    expect(result.success).toBe(true);
  });

  it("accepts a row with only a provider person id", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ linkedinUrl: null }),
    );
    expect(result.success).toBe(true);
  });

  it("refuses a row with no identity at all", () => {
    const result = sourcingRunNormalizedRowSchema.safeParse(
      baseRow({ linkedinUrl: null, providerPersonId: null }),
    );
    expect(result.success).toBe(false);
  });

  it("refuses an empty full name", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ fullName: "" }))
        .success,
    ).toBe(false);
  });

  it("refuses a non-canonical LinkedIn URL", () => {
    for (const value of [
      "linkedin.com/in/jane-doe",
      "http://www.linkedin.com/in/jane-doe",
      "https://linkedin.com/in/jane-doe",
      "https://www.linkedin.com/pub/jane-doe",
    ]) {
      expect(
        sourcingRunNormalizedRowSchema.safeParse(
          baseRow({ linkedinUrl: value }),
        ).success,
      ).toBe(false);
    }
  });

  it("refuses a checksum that is not lowercase hex sha256", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(
        baseRow({ contentChecksum: "not-a-checksum" }),
      ).success,
    ).toBe(false);
  });

  it("refuses an unknown field", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ extra: "field" }))
        .success,
    ).toBe(false);
  });

  it("refuses a zero or negative provider rank", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(baseRow({ providerRank: 0 }))
        .success,
    ).toBe(false);
  });

  it("accepts legacy snapshots but never lets malformed v3 fall through", () => {
    expect(
      sourcingRunNormalizedRowSchema.safeParse(
        baseRow({ profileJson: { fullName: "Legacy", schemaVersion: 2 } }),
      ).success,
    ).toBe(true);
    expect(
      sourcingRunNormalizedRowSchema.safeParse(
        baseRow({ profileJson: { fullName: "Broken", schemaVersion: 3 } }),
      ).success,
    ).toBe(false);
  });
});

describe("sourcing profile v3 contract", () => {
  const collectionEvidence = {
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount: 0,
  };
  const profile = () => ({
    collectionEvidence: {
      currentEmployment: collectionEvidence,
      pastEmployment: collectionEvidence,
      schools: {
        invalidWithinLimitCount: 0,
        omittedByLimitCount: 0,
        receivedCount: 1,
      },
    },
    currentCompanyName: null,
    currentEmployment: [],
    currentTitle: null,
    fullName: "Synthetic Person",
    headline: null,
    linkedinUrl: "https://www.linkedin.com/in/synthetic-person",
    location: null,
    pastEmployment: [],
    photoUrl: null,
    schemaVersion: 3,
    schools: [
      {
        degree: "Bachelor of Science",
        degreeTruncated: false,
        description: "Research\nSociety",
        descriptionTruncated: false,
        endDate: { precision: "year", value: "2020" },
        location: "Toronto, Canada",
        locationTruncated: false,
        name: "Example University",
        startDate: { precision: "year", value: "2016" },
      },
    ],
  });

  it("accepts the bounded education details and partial dates", () => {
    expect(sourcingProfileV3Schema.safeParse(profile()).success).toBe(true);
  });

  it("refuses contradictory collection-loss evidence", () => {
    expect(
      sourcingProfileV3Schema.safeParse({
        ...profile(),
        collectionEvidence: {
          ...profile().collectionEvidence,
          schools: {
            invalidWithinLimitCount: 0,
            omittedByLimitCount: 4,
            receivedCount: 1,
          },
        },
      }).success,
    ).toBe(false);
  });

  it("refuses arbitrary nested and unsolicited contact fields", () => {
    const value = profile();
    expect(
      sourcingProfileV3Schema.safeParse({
        ...value,
        schools: [{ ...value.schools[0], email: "person@example.test" }],
      }).success,
    ).toBe(false);
  });
});

describe("sourcingRunLinkedInUrlPattern", () => {
  it("matches the exact canonical shape the normalizer stores", () => {
    expect(
      sourcingRunLinkedInUrlPattern.test(
        "https://www.linkedin.com/in/jane-doe",
      ),
    ).toBe(true);
    expect(
      sourcingRunLinkedInUrlPattern.test("https://www.linkedin.com/in/"),
    ).toBe(false);
  });
});

describe("sourcingRunBatchSizeSchema", () => {
  it("accepts exactly the five supported sizes", () => {
    for (const size of [100, 200, 300, 400, 500]) {
      expect(sourcingRunBatchSizeSchema.safeParse(size).success).toBe(true);
    }
  });

  it("refuses any other size", () => {
    for (const size of [0, 50, 150, 600, 301]) {
      expect(sourcingRunBatchSizeSchema.safeParse(size).success).toBe(false);
    }
  });
});

describe("sourcingRunFailFunctionCodes", () => {
  it("excludes codes written only by protected settlement paths", () => {
    expect(sourcingRunFailFunctionCodes).not.toContain(
      "workflow_retries_exhausted",
    );
    expect(sourcingRunFailFunctionCodes).not.toContain("role_inactive");
    expect(sourcingRunFailFunctionCodes).not.toContain("requester_inactive");
    expect(sourcingRunFailFunctionCodes).not.toContain(
      "sourcing_scoring_incomplete",
    );
    expect(sourcingRunFailureCodes).toContain("workflow_retries_exhausted");
    expect(sourcingRunFailureCodes).toContain("role_inactive");
    expect(sourcingRunFailureCodes).toContain("requester_inactive");
    expect(sourcingRunFailureCodes).toContain("sourcing_scoring_incomplete");
    expect(sourcingRunFailFunctionCodes.length).toBe(
      sourcingRunFailureCodes.length - 4,
    );
  });
});

describe("checklist scan caps", () => {
  it("defaults the credit cap to 250 credits, inside the stored range", () => {
    expect(sourcingRunDefaultCreditCapMilli).toBe(250_000);
    expect(sourcingRunDefaultCreditCapMilli).toBeGreaterThanOrEqual(
      sourcingRunMinimumCreditCapMilli,
    );
    expect(sourcingRunDefaultCreditCapMilli).toBeLessThanOrEqual(
      sourcingRunMaximumCreditCapMilli,
    );
  });
});

describe("scored checklist row evidence (PRO-316, PRO-343)", () => {
  const detail = {
    ageBasis: null,
    companyHeadcount: null,
    companyRoundOn: null,
    companyStage: null,
    definitionId: null,
    employer: null,
    estimatedAge: null,
    graduationYear: null,
    growthMeasured: null,
    growthPctPerYear: null,
    inferredGender: null,
    months: null,
    promotions: null,
    stageMeasured: null,
    truncated: null,
    years: null,
  };
  const v4Detail = Object.fromEntries(
    Object.entries(detail).filter(([key]) => key !== "companyRoundOn"),
  );
  const scoredRow = (
    schemaVersion: number,
    evidence: object,
    evaluatorVersion?: number,
    envelope: object = {},
  ) => ({
    ...baseRow(),
    band: "match",
    checklistEvidence: {
      closeness: 1,
      ...(evaluatorVersion === undefined ? {} : { evaluatorVersion }),
      ...envelope,
      judgement: { state: "none" },
      requirements: [
        {
          closeness: 1,
          evidence,
          id: "worked-at-ramp",
          judgement: null,
          status: "pass",
        },
      ],
      schemaVersion,
    },
    matchRank: 1,
    matchScore: 100,
    signalScores: {
      criteria: [],
      facts: {
        tenure: { averageMonths: null, currentMonths: null, employers: 0 },
        trajectory: { label: "unknown", promotions: 0, spanMonths: null },
      },
      judgementPending: 0,
      schemaVersion: 1,
    },
  });

  const v7Envelope = { profileSchemaVersion: 5, provider: "exa" };

  it("accepts v7 evidence naming its provider and profile schema version", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(7, detail, 2, v7Envelope))
        .success,
    ).toBe(true);
    expect(
      sourcingRunScoredRowSchema.safeParse(
        scoredRow(7, detail, 2, { profileSchemaVersion: 4, provider: "crust" }),
      ).success,
    ).toBe(true);
  });

  it("refuses v7 evidence without a provider or a profile schema version", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(7, detail, 2)).success,
    ).toBe(false);
    expect(
      sourcingRunScoredRowSchema.safeParse(
        scoredRow(7, detail, 2, { provider: "exa" }),
      ).success,
    ).toBe(false);
    expect(
      sourcingRunScoredRowSchema.safeParse(
        scoredRow(7, detail, 2, { profileSchemaVersion: 6, provider: "exa" }),
      ).success,
    ).toBe(false);
  });

  it("refuses v6 evidence: only the current envelope is written", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(6, detail, 1)).success,
    ).toBe(false);
  });

  it("refuses v5 evidence: only the current envelope is written", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(5, detail)).success,
    ).toBe(false);
  });

  it("refuses an unknown newer envelope", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(8, detail, 2, v7Envelope))
        .success,
    ).toBe(false);
  });

  it("refuses v4 evidence: only the current envelope is written", () => {
    expect(
      sourcingRunScoredRowSchema.safeParse(scoredRow(4, v4Detail)).success,
    ).toBe(false);
  });
});

describe("Exa run request refusals", () => {
  it("names the two refusals only an Exa request can get", () => {
    expect([...sourcingRunRequestRefusalCodes]).toEqual([
      "plan_missing",
      "plan_exhausted",
    ]);
  });
});
