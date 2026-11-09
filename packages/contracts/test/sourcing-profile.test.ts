import { describe, expect, it } from "vitest";

import {
  sourcingProfileMaximumEmploymentEntries,
  sourcingProfileMaximumTextLength,
  sourcingProfileSnapshotSchema,
  sourcingProfileV3Schema,
  sourcingProfileV4Schema,
  sourcingProfileV5Schema,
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

const oneEntryEvidence = {
  invalidWithinLimitCount: 0,
  omittedByLimitCount: 0,
  receivedCount: 1,
};

const v3OneEntryEvidence = {
  currentEmployment: oneEntryEvidence,
  pastEmployment: knownEmptyEvidence,
  schools: knownEmptyEvidence,
};
const v4OneEntryEvidence = {
  ...v3OneEntryEvidence,
  employmentTruncated: false,
};

function oneEmploymentEntry(entry: Record<string, unknown>) {
  return [
    {
      companyId: null,
      employerName: "Ramp",
      endDate: null,
      startDate: null,
      title: "Engineer",
      ...entry,
    },
  ];
}

function v3WithOneEntry(entry: Record<string, unknown>) {
  return baseV3({
    collectionEvidence: v3OneEntryEvidence,
    currentEmployment: oneEmploymentEntry(entry),
  });
}

function v4WithOneEntry(entry: Record<string, unknown>) {
  return baseV4({
    collectionEvidence: v4OneEntryEvidence,
    currentEmployment: oneEmploymentEntry(entry),
  });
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

  it("still refuses an employment entry carrying employerDomain", () => {
    expect(
      sourcingProfileV3Schema.safeParse(
        v3WithOneEntry({ employerDomain: "ramp.com" }),
      ).success,
    ).toBe(false);
    expect(sourcingProfileV3Schema.safeParse(v3WithOneEntry({})).success).toBe(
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

  it.each([
    ["absent", {}],
    ["null", { employerDomain: null }],
    ["a canonical domain", { employerDomain: "ramp.com" }],
    ["a stored link shortener", { employerDomain: "bit.ly" }],
  ])("accepts an employment entry whose employerDomain is %s", (_, entry) => {
    expect(
      sourcingProfileV4Schema.safeParse(v4WithOneEntry(entry)).success,
    ).toBe(true);
  });

  it.each(["www.ramp.com", "Ramp.com", "http://ramp.com", "", "localhost", 42])(
    "refuses a non-canonical employerDomain %j",
    (employerDomain) => {
      expect(
        sourcingProfileV4Schema.safeParse(v4WithOneEntry({ employerDomain }))
          .success,
      ).toBe(false);
    },
  );

  it("still refuses any other unknown employment entry key", () => {
    expect(
      sourcingProfileV4Schema.safeParse(
        v4WithOneEntry({ companyWebsite: "http://ramp.com" }),
      ).success,
    ).toBe(false);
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

function baseV5(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    currentCompanyName: "Ramp",
    currentEmployment: [
      {
        employerName: "Ramp",
        endDate: null,
        location: "New York, NY",
        providerCompanyId: "exa-company-1",
        startDate: { precision: "month", value: "2023-04" },
        title: "Engineer",
      },
    ],
    currentTitle: "Engineer",
    exaPersonId: "exa-person-1",
    firstName: "Jamie",
    fullName: "Jamie Rivera",
    linkedinUrl: "https://www.linkedin.com/in/jamie-rivera",
    location: "New York, NY",
    observedAt: "2026-10-01T00:00:00.000Z",
    pastEmployment: [],
    schemaVersion: 5,
    schools: [
      {
        degree: "BS Computer Science",
        endYear: 2015,
        name: "Example University",
        startYear: 2011,
      },
    ],
    ...overrides,
  };
}

describe("sourcingProfileV5Schema (Exa people search)", () => {
  it("parses a v5 snapshot and keeps the provider ids as strings", () => {
    const parsed = sourcingProfileV5Schema.parse(baseV5());
    expect(parsed.exaPersonId).toBe("exa-person-1");
    expect(parsed.currentEmployment[0]?.providerCompanyId).toBe(
      "exa-company-1",
    );
    expect(parsed.schools[0]?.degree).toBe("BS Computer Science");
  });

  it("keeps an optional display headline and refuses blank or oversized values", () => {
    expect(
      sourcingProfileV5Schema.parse(baseV5({ headline: "Growth at Example" }))
        .headline,
    ).toBe("Growth at Example");
    expect(sourcingProfileV5Schema.parse(baseV5()).headline).toBeUndefined();
    for (const headline of ["", "x".repeat(501), null, 7]) {
      expect(
        sourcingProfileV5Schema.safeParse(baseV5({ headline })).success,
      ).toBe(false);
    }
  });

  it("carries an optional bounded profile text, and refuses an empty or oversized one", () => {
    expect(
      sourcingProfileV5Schema.parse(baseV5({ profileText: "## About\nText." }))
        .profileText,
    ).toBe("## About\nText.");
    expect(sourcingProfileV5Schema.parse(baseV5()).profileText).toBeUndefined();
    expect(
      sourcingProfileV5Schema.safeParse(
        baseV5({ profileText: "x".repeat(sourcingProfileMaximumTextLength) }),
      ).success,
    ).toBe(true);
    for (const profileText of ["", "x".repeat(4_001), null, 7]) {
      expect(
        sourcingProfileSnapshotSchema.safeParse(baseV5({ profileText }))
          .success,
      ).toBe(false);
    }
    // The key belongs to v5 alone: a v4 snapshot stays closed to it.
    expect(
      sourcingProfileV4Schema.safeParse(baseV4({ profileText: "Text." }))
        .success,
    ).toBe(false);
  });

  it("parses through the union snapshot schema, and a malformed v5 cannot fall through the legacy branch", () => {
    expect(sourcingProfileSnapshotSchema.safeParse(baseV5()).success).toBe(
      true,
    );
    expect(
      sourcingProfileSnapshotSchema.safeParse(baseV5({ exaPersonId: "" }))
        .success,
    ).toBe(false);
  });

  it.each([
    [
      "a numeric provider company id",
      {
        currentEmployment: [
          {
            employerName: "Ramp",
            endDate: null,
            location: null,
            providerCompanyId: 42,
            startDate: null,
            title: null,
          },
        ],
      },
    ],
    [
      "a non-canonical LinkedIn URL",
      { linkedinUrl: "https://linkedin.com/in/Jamie-Rivera/" },
    ],
    [
      "an upper-case LinkedIn slug",
      { linkedinUrl: "https://www.linkedin.com/in/Jamie" },
    ],
    ["a missing LinkedIn URL", { linkedinUrl: null }],
    ["a missing Exa person id", { exaPersonId: undefined }],
    ["a photo URL", { photoUrl: null }],
    ["a headline", { headline: null }],
    ["an observation that is not a timestamp", { observedAt: "yesterday" }],
    [
      "a school year out of range",
      {
        schools: [{ degree: null, endYear: 3000, name: "X", startYear: null }],
      },
    ],
    ["a v4 collection evidence block", { collectionEvidence: {} }],
    [
      "too many employment entries",
      {
        pastEmployment: Array.from(
          { length: sourcingProfileMaximumEmploymentEntries + 1 },
          () => ({
            employerName: null,
            endDate: null,
            location: null,
            providerCompanyId: null,
            startDate: null,
            title: null,
          }),
        ),
      },
    ],
  ])("refuses %s", (_label, overrides) => {
    expect(sourcingProfileV5Schema.safeParse(baseV5(overrides)).success).toBe(
      false,
    );
  });

  it("is not satisfied by a v4 snapshot", () => {
    expect(sourcingProfileV5Schema.safeParse(baseV4()).success).toBe(false);
  });
});
