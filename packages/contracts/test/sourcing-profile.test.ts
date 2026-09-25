import { describe, expect, it } from "vitest";

import {
  sourcingProfileMaximumEmploymentEntries,
  sourcingProfileSnapshotSchema,
  sourcingProfileV3Schema,
  sourcingProfileV4Schema,
} from "../src/index.js";

const knownEmptyEvidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 0,
};

function baseV3(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    collectionEvidence: {
      currentEmployment: knownEmptyEvidence,
      pastEmployment: knownEmptyEvidence,
      schools: knownEmptyEvidence,
    },
    currentCompanyName: null,
    currentEmployment: [],
    currentTitle: null,
    fullName: "Jamie Rivera",
    headline: null,
    linkedinUrl: null,
    location: null,
    pastEmployment: [],
    photoUrl: null,
    schemaVersion: 3,
    schools: [],
    ...overrides,
  };
}

function baseV4(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    collectionEvidence: {
      currentEmployment: knownEmptyEvidence,
      employmentTruncated: false,
      pastEmployment: knownEmptyEvidence,
      schools: knownEmptyEvidence,
    },
    currentCompanyName: null,
    currentEmployment: [],
    currentTitle: null,
    fullName: "Jamie Rivera",
    headline: null,
    linkedinUrl: null,
    location: null,
    pastEmployment: [],
    photoUrl: null,
    schemaVersion: 4,
    schools: [],
    ...overrides,
  };
}

describe("sourcingProfileV3Schema (kept read-only, exactly as before v4)", () => {
  it("still parses a v3 snapshot unchanged", () => {
    expect(sourcingProfileV3Schema.safeParse(baseV3()).success).toBe(true);
  });

  it("still caps employment entries at its own historical 10, not the bumped v4 constant", () => {
    const entries = Array.from({ length: 11 }, (_, index) => ({
      companyId: null,
      employerName: `Company ${String(index)}`,
      endDate: null,
      startDate: null,
      title: "Engineer",
    }));
    const result = sourcingProfileV3Schema.safeParse(
      baseV3({
        collectionEvidence: {
          currentEmployment: {
            invalidWithinLimitCount: 0,
            omittedByLimitCount: 1,
            receivedCount: 11,
          },
          pastEmployment: knownEmptyEvidence,
          schools: knownEmptyEvidence,
        },
        currentEmployment: entries,
      }),
    );
    expect(result.success).toBe(false);
  });

  it("still parses through the union snapshot schema", () => {
    expect(sourcingProfileSnapshotSchema.safeParse(baseV3()).success).toBe(
      true,
    );
  });
});

describe("sourcingProfileV4Schema", () => {
  it("accepts 20 employment entries, which v3 refused", () => {
    expect(sourcingProfileMaximumEmploymentEntries).toBe(20);
    const entries = Array.from({ length: 20 }, (_, index) => ({
      companyId: null,
      employerName: `Company ${String(index)}`,
      endDate: null,
      startDate: null,
      title: "Engineer",
    }));
    const result = sourcingProfileV4Schema.safeParse(
      baseV4({
        collectionEvidence: {
          currentEmployment: {
            invalidWithinLimitCount: 0,
            omittedByLimitCount: 0,
            receivedCount: 20,
          },
          employmentTruncated: false,
          pastEmployment: knownEmptyEvidence,
          schools: knownEmptyEvidence,
        },
        currentEmployment: entries,
      }),
    );
    expect(result.success).toBe(true);
  });

  it("requires employmentTruncated to match whether either array actually lost entries", () => {
    const truncatedEvidence = {
      invalidWithinLimitCount: 0,
      omittedByLimitCount: 5,
      receivedCount: 25,
    };
    const entries = Array.from({ length: 20 }, (_, index) => ({
      companyId: null,
      employerName: `Company ${String(index)}`,
      endDate: null,
      startDate: null,
      title: "Engineer",
    }));

    const mismatched = sourcingProfileV4Schema.safeParse(
      baseV4({
        collectionEvidence: {
          currentEmployment: truncatedEvidence,
          employmentTruncated: false,
          pastEmployment: knownEmptyEvidence,
          schools: knownEmptyEvidence,
        },
        currentEmployment: entries,
      }),
    );
    expect(mismatched.success).toBe(false);

    const matched = sourcingProfileV4Schema.safeParse(
      baseV4({
        collectionEvidence: {
          currentEmployment: truncatedEvidence,
          employmentTruncated: true,
          pastEmployment: knownEmptyEvidence,
          schools: knownEmptyEvidence,
        },
        currentEmployment: entries,
      }),
    );
    expect(matched.success).toBe(true);
  });

  it("allows employmentTruncated to be null when collection evidence itself is unknown", () => {
    const unknownEvidence = {
      invalidWithinLimitCount: null,
      omittedByLimitCount: null,
      receivedCount: null,
    };
    const result = sourcingProfileV4Schema.safeParse(
      baseV4({
        collectionEvidence: {
          currentEmployment: unknownEvidence,
          employmentTruncated: null,
          pastEmployment: unknownEvidence,
          schools: knownEmptyEvidence,
        },
      }),
    );
    expect(result.success).toBe(true);
  });

  it("parses through the union snapshot schema alongside v3 and legacy", () => {
    expect(sourcingProfileSnapshotSchema.safeParse(baseV4()).success).toBe(
      true,
    );
    expect(
      sourcingProfileSnapshotSchema.safeParse({ schemaVersion: 1 }).success,
    ).toBe(true);
  });
});
