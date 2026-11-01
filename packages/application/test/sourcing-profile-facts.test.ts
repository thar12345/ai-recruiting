import { describe, expect, it } from "vitest";

import { sourcingCrustSearchSpecSchema } from "@provena/contracts";
import type { PartialCalendarDate } from "@provena/domain";

import {
  buildEmployerStints,
  careerSpanMonths,
  employerStintsForQuantifier,
  readProfile,
} from "../src/sourcing-profile-facts.ts";
import { scoreSourcingRunRows } from "../src/sourcing-signal-scorer.ts";

const year = (value: string): PartialCalendarDate => ({
  precision: "year",
  value,
});
const day = (value: string): PartialCalendarDate => ({
  precision: "day",
  value,
});

describe("school reading", () => {
  it("keeps degree, start and end dates on a v4 school entry", () => {
    const profile = readProfile({
      schools: [
        {
          degree: "Bachelor of Science",
          description: "ignored",
          endDate: { precision: "year", value: "2022" },
          name: "Example University",
          startDate: { precision: "year", value: "2018" },
        },
      ],
    });
    expect(profile.schools).toEqual([
      {
        degree: "Bachelor of Science",
        endDate: year("2022"),
        name: "Example University",
        startDate: year("2018"),
      },
    ]);
  });

  it("still drops a blank, missing or non-object entry", () => {
    const profile = readProfile({
      schools: [
        { name: "Kept" },
        { name: "   " },
        { degree: "No name" },
        "Example",
        null,
        { name: 7 },
      ],
    });
    expect(profile.schools.map((school) => school.name)).toEqual(["Kept"]);
  });

  it("reads a blank or non-string degree as null", () => {
    const profile = readProfile({
      schools: [
        { degree: "  ", name: "A" },
        { degree: 4, name: "B" },
        { degree: null, name: "C" },
      ],
    });
    expect(profile.schools.map((school) => school.degree)).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("reads a malformed date as null and keeps the entry's other date", () => {
    const profile = readProfile({
      schools: [
        {
          endDate: { precision: "year", value: "2022" },
          name: "A",
          startDate: { precision: "year", value: "not-a-year" },
        },
        {
          endDate: "2022",
          name: "B",
          startDate: { precision: "year", value: "2019" },
        },
      ],
    });
    expect(profile.schools[0]!.startDate).toBeNull();
    expect(profile.schools[0]!.endDate).toEqual(year("2022"));
    expect(profile.schools[1]!.endDate).toBeNull();
    expect(profile.schools[1]!.startDate).toEqual(year("2019"));
  });

  it("reads v2 entries (no degree key) and v1 entries (name only) with nulls", () => {
    const profile = readProfile({
      schools: [
        {
          endDate: { precision: "year", value: "2020" },
          name: "V2",
          startDate: null,
        },
        { name: "V1" },
      ],
    });
    expect(profile.schools[0]).toEqual({
      degree: null,
      endDate: year("2020"),
      name: "V2",
      startDate: null,
    });
    expect(profile.schools[1]).toEqual({
      degree: null,
      endDate: null,
      name: "V1",
      startDate: null,
    });
  });
});

describe("careerSpanMonths", () => {
  const asOf: PartialCalendarDate = { precision: "day", value: "2026-01-01" };

  function stintsFor(
    past: readonly { startDate: PartialCalendarDate | null }[],
  ) {
    const profile = readProfile({
      currentEmployment: [],
      pastEmployment: past.map((entry, index) => ({
        companyId: 100 + index,
        employerName: `Employer ${String(index)}`,
        endDate: null,
        startDate: entry.startDate,
        title: "Engineer",
      })),
    });
    return buildEmployerStints(profile, asOf);
  }

  it("runs from the earliest stint start to the as-of date", () => {
    const stints = stintsFor([
      { startDate: day("2022-01-01") },
      { startDate: day("2020-01-01") },
    ]);
    expect(careerSpanMonths(stints, asOf)).toBe(72);
  });

  it("is null with no dated stint", () => {
    expect(careerSpanMonths(stintsFor([{ startDate: null }]), asOf)).toBeNull();
    expect(careerSpanMonths([], asOf)).toBeNull();
  });

  it("is 0 when the only job starts in the as-of month", () => {
    expect(
      careerSpanMonths(stintsFor([{ startDate: day("2026-01-01") }]), asOf),
    ).toBe(0);
  });

  it("ignores an undated stint beside a dated one", () => {
    const stints = stintsFor([
      { startDate: null },
      { startDate: day("2025-01-01") },
    ]);
    expect(careerSpanMonths(stints, asOf)).toBe(12);
  });
});

describe("employerStintsForQuantifier", () => {
  const asOf: PartialCalendarDate = { precision: "day", value: "2026-01-01" };

  function entry(
    companyId: number,
    startDate: PartialCalendarDate | null,
    endDate: PartialCalendarDate | null,
  ) {
    return {
      companyId,
      employerName: `Employer ${String(companyId)}`,
      endDate,
      startDate,
      title: "Engineer",
    };
  }

  const stints = buildEmployerStints(
    readProfile({
      currentEmployment: [
        entry(1, day("2024-01-01"), null),
        entry(2, day("2024-06-01"), null),
      ],
      pastEmployment: [
        entry(3, day("2018-01-01"), day("2020-01-01")),
        // A past-array entry with no end date still reads as ongoing.
        entry(4, day("2021-01-01"), null),
        // A rehire: company 1 again, folded into its one current stint.
        entry(1, day("2016-01-01"), day("2017-01-01")),
        // No start date: the stint has no dated entry, so no providerCompanyId.
        entry(5, null, day("2015-01-01")),
      ],
    }),
    asOf,
  );

  const idsOf = (scope: ReturnType<typeof employerStintsForQuantifier>) =>
    scope.map((stint) => stint.providerCompanyId);

  it("folds the fixture into one stint per employer", () => {
    expect(idsOf(stints)).toEqual(["1", "2", "3", "4", null]);
  });

  it("reads current as every stint marked current, concurrent and rehired ones included", () => {
    expect(idsOf(employerStintsForQuantifier(stints, "current"))).toEqual([
      "1",
      "2",
      "4",
    ]);
  });

  it("reads past as every other stint, and never a rehired employer", () => {
    // The fifth stint is returned too: it is past, with providerCompanyId null.
    expect(idsOf(employerStintsForQuantifier(stints, "past"))).toEqual([
      "3",
      null,
    ]);
    expect(
      idsOf(employerStintsForQuantifier(stints, "past")).filter(
        (id) => id !== null,
      ),
    ).toEqual(["3"]);
  });

  it("reads any as every stint, in buildEmployerStints order", () => {
    const scope = employerStintsForQuantifier(stints, "any");
    expect(scope).toBe(stints);
    expect(idsOf(scope)).toEqual(["1", "2", "3", "4", null]);
  });
});

describe("signal scorer is blind to the widened school entry", () => {
  it("returns deep-equal output with and without degree and dates", () => {
    const spec = sourcingCrustSearchSpecSchema.parse({
      filters: [],
      ranking: [
        {
          kind: "signal",
          signal: "school_set",
          text: null,
          values: ["Example University"],
          weight: "high",
        },
        {
          kind: "signal",
          max: 10,
          min: 2,
          signal: "experience_fit",
          text: null,
          values: null,
          weight: "medium",
        },
      ],
      sort: "stable",
    });
    const employment = [
      {
        companyId: 1,
        employerName: "Ramp",
        endDate: null,
        startDate: { precision: "month", value: "2019-03" },
        title: "Engineer",
      },
    ];
    const rich = scoreSourcingRunRows(
      spec,
      [
        {
          profileJson: {
            currentEmployment: employment,
            pastEmployment: [],
            schools: [
              {
                degree: "Bachelor of Science",
                endDate: { precision: "year", value: "2019" },
                name: "Example University",
                startDate: { precision: "year", value: "2015" },
              },
            ],
            schemaVersion: 4,
          },
          providerRank: 1,
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    const bare = scoreSourcingRunRows(
      spec,
      [
        {
          profileJson: {
            currentEmployment: employment,
            pastEmployment: [],
            schools: [{ name: "Example University" }],
            schemaVersion: 4,
          },
          providerRank: 1,
        },
      ],
      { asOfDateUtc: "2026-01-01" },
    );
    expect(rich).toEqual(bare);
  });
});

describe("reading a v5 (Exa) profile", () => {
  const v5 = {
    currentCompanyName: "Northwind Synthetic",
    currentEmployment: [
      {
        employerName: "Northwind Synthetic",
        endDate: null,
        location: null,
        providerCompanyId: "synthetic-company-1",
        startDate: { precision: "month", value: "2025-01" },
        title: "Staff Synthetic Engineer",
      },
    ],
    currentTitle: "Staff Synthetic Engineer",
    exaPersonId: "synthetic-person-1",
    firstName: "Avery",
    fullName: "Avery Quillfeather",
    linkedinUrl: "https://www.linkedin.com/in/synthetic-avery-quillfeather",
    location: "Synthetic City, Nowhere",
    observedAt: null,
    pastEmployment: [],
    schemaVersion: 5,
    schools: [
      {
        degree: "BSc Synthetic Studies",
        endYear: 2014,
        name: "Synthetic University",
        startYear: 2010,
      },
    ],
  };

  it("keys employers by the provider's text company id", () => {
    const profile = readProfile(v5);
    expect(profile.currentEmployment.map((e) => e.providerCompanyId)).toEqual([
      "synthetic-company-1",
    ]);
    expect(
      buildEmployerStints(profile, {
        precision: "day",
        value: "2026-10-01",
      }).map((stint) => stint.providerCompanyId),
    ).toEqual(["synthetic-company-1"]);
  });

  it("reads a v4 integer company id as the same text a v5 entry would carry", () => {
    const profile = readProfile({
      currentEmployment: [
        { companyId: 42, employerName: "Ramp", endDate: null, startDate: null },
      ],
      schemaVersion: 4,
    });
    expect(profile.currentEmployment[0]?.providerCompanyId).toBe("42");
    expect(profile.provider).toBe("crust");
  });

  it("reads school years as year-precision dates", () => {
    expect(readProfile(v5).schools).toEqual([
      {
        degree: "BSc Synthetic Studies",
        endDate: { precision: "year", value: "2014" },
        name: "Synthetic University",
        startDate: { precision: "year", value: "2010" },
      },
    ]);
  });

  it("names the given name, location, provider and schema version", () => {
    const profile = readProfile(v5);
    expect(profile.firstName).toBe("Avery");
    expect(profile.location).toBe("Synthetic City, Nowhere");
    expect(profile.provider).toBe("exa");
    expect(profile.schemaVersion).toBe(5);
  });

  it("reads a v5 employment as complete, since Exa returns a whole entity", () => {
    expect(readProfile(v5).employmentTruncated).toBe(false);
    expect(readProfile({ ...v5, schemaVersion: 4 }).employmentTruncated).toBe(
      null,
    );
  });

  it("reads nothing about a snapshot that is not a record", () => {
    expect(readProfile(null).provider).toBeNull();
    expect(readProfile(null).schemaVersion).toBeNull();
  });
});
