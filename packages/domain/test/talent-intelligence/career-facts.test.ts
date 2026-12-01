import { describe, expect, expectTypeOf, it } from "vitest";

import {
  buildPersonCareerFacts,
  careerFactsFiguresAsOf,
  careerHistoryClaimKeys,
  careerSeniorityValues,
  personCareerFactsRuleVersion,
  readCareerHistory,
  roleBrainSeniorityLevels,
  unreadablePersonCareerFacts,
  type CareerHistoryInput,
  type CareerHistoryJob,
} from "../../src/index.js";

const asOf = "2026-11-01";

function job(overrides: Partial<CareerHistoryJob> = {}): CareerHistoryJob {
  return {
    employerDomain: null,
    employerName: "Acme",
    endDate: null,
    providerCompanyId: "1",
    source: "current",
    sourceIndex: 0,
    startDate: null,
    title: "Software Engineer",
    ...overrides,
  };
}

function history(
  jobs: readonly CareerHistoryJob[],
  overrides: Partial<CareerHistoryInput> = {},
): CareerHistoryInput {
  return {
    jobs,
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
    ...overrides,
  };
}

const month = (value: string) => ({ precision: "month", value }) as const;
const day = (value: string) => ({ precision: "day", value }) as const;
const year = (value: string) => ({ precision: "year", value }) as const;

describe("careerFactsFiguresAsOf", () => {
  it("is the first day of the UTC month", () => {
    expect(careerFactsFiguresAsOf(new Date("2026-11-29T23:59:59Z"))).toBe(
      "2026-11-01",
    );
    expect(careerFactsFiguresAsOf(new Date("2027-01-01T00:00:00Z"))).toBe(
      "2027-01-01",
    );
  });
});

describe("career fact vocabularies", () => {
  it("states seniority on the Role Brain levels plus unknown", () => {
    expect(careerSeniorityValues).toEqual([
      ...roleBrainSeniorityLevels,
      "unknown",
    ]);
    expect(personCareerFactsRuleVersion).toBe(1);
  });
});

describe("the builder input", () => {
  it("has no field for a name, school, location, text or link", () => {
    for (const key of [
      "schools",
      "fullName",
      "firstName",
      "location",
      "profileText",
      "linkedinUrl",
      "headline",
    ] as const) {
      expectTypeOf<CareerHistoryJob>().not.toHaveProperty(key);
      expectTypeOf<CareerHistoryInput>().not.toHaveProperty(key);
    }
  });
});

describe("buildPersonCareerFacts", () => {
  it("builds one current job", () => {
    const facts = buildPersonCareerFacts(
      history([job({ startDate: day("2024-02-01") })]),
      asOf,
    );
    expect(facts.buildStatus).toBe("built");
    expect(facts.employerCount).toBe(1);
    expect(facts.currentStintOrdinal).toBe(1);
    expect(facts.monthsAtCurrentEmployer).toBe(33);
    expect(facts.monthsInCurrentTitle).toBe(33);
    expect(facts.titleChangesAtCurrentEmployer).toBe(0);
    expect(facts.monthsSinceLastTitleChange).toBeNull();
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(0);
    expect(facts.promotedIntoCurrentTitleHeuristic).toBe(false);
    expect(facts.stints).toEqual([
      {
        employerDomain: null,
        employerName: "Acme",
        endMonth: null,
        endPrecision: null,
        functionKey: "engineering",
        isCurrent: true,
        ordinal: 1,
        providerCompanyId: "1",
        seniorityMax: "unknown",
        seniorityMin: "unknown",
        source: "current",
        sourceIndex: 0,
        spanEndMonth: null,
        spanEndPrecision: null,
        spanIsCurrent: true,
        spanOrdinal: 1,
        spanStartMonth: "2024-02-01",
        spanStartPrecision: "month",
        startMonth: "2024-02-01",
        startPrecision: "month",
        title: "Software Engineer",
        titleOrdinal: 1,
      },
    ]);
  });

  it("groups several titles at one employer in date order", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: month("2023-01"), title: "Staff Engineer" }),
        job({
          endDate: month("2023-01"),
          source: "past",
          sourceIndex: 0,
          startDate: month("2020-06"),
          title: "Senior Engineer",
        }),
        job({
          endDate: month("2020-06"),
          source: "past",
          sourceIndex: 1,
          startDate: month("2018-01"),
          title: "Engineer",
        }),
      ]),
      asOf,
    );
    expect(facts.stints.map((stint) => stint.title)).toEqual([
      "Engineer",
      "Senior Engineer",
      "Staff Engineer",
    ]);
    expect(facts.stints.map((stint) => stint.titleOrdinal)).toEqual([1, 2, 3]);
    expect(new Set(facts.stints.map((stint) => stint.spanOrdinal))).toEqual(
      new Set([1]),
    );
    expect(new Set(facts.stints.map((stint) => stint.spanStartMonth))).toEqual(
      new Set(["2018-01-01"]),
    );
    expect(facts.stints.every((stint) => stint.spanEndMonth === null)).toBe(
      true,
    );
    expect(facts.currentStintOrdinal).toBe(3);
    expect(facts.titleChangesAtCurrentEmployer).toBe(2);
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(2);
    expect(facts.promotedIntoCurrentTitleHeuristic).toBe(true);
    expect(facts.monthsAtCurrentEmployer).toBe(105);
    expect(facts.monthsInCurrentTitle).toBe(45);
    expect(facts.monthsSinceLastTitleChange).toBe(45);
  });

  it("counts a run of the same title as one title", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: month("2022-01"), title: "Senior  Engineer" }),
        job({
          endDate: month("2022-01"),
          source: "past",
          startDate: month("2019-01"),
          title: "senior engineer",
        }),
      ]),
      asOf,
    );
    expect(facts.titleChangesAtCurrentEmployer).toBe(0);
    expect(facts.monthsInCurrentTitle).toBe(facts.monthsAtCurrentEmployer);
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(0);
  });

  it("does not count an internship becoming a base role as a promotion", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: month("2021-01"), title: "Engineer" }),
        job({
          endDate: month("2021-01"),
          source: "past",
          startDate: month("2020-01"),
          title: "Engineering Intern",
        }),
      ]),
      asOf,
    );
    expect(facts.titleChangesAtCurrentEmployer).toBe(1);
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(0);
    expect(facts.promotedIntoCurrentTitleHeuristic).toBe(false);
  });

  it("treats a missing title as different from any title and never as a promotion", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: month("2021-01"), title: "Director" }),
        job({
          endDate: month("2021-01"),
          source: "past",
          startDate: month("2020-01"),
          title: null,
        }),
      ]),
      asOf,
    );
    expect(facts.titleChangesAtCurrentEmployer).toBe(1);
    expect(facts.promotionsAtCurrentEmployerHeuristic).toBe(0);
    expect(facts.promotedIntoCurrentTitleHeuristic).toBe(false);
    expect(facts.stints.find((stint) => stint.title === null)).toMatchObject({
      functionKey: "other",
      seniorityMax: "unknown",
      seniorityMin: "unknown",
    });
  });

  it("takes the latest-started current job at overlapping employers", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "Founded Co",
          providerCompanyId: "10",
          startDate: month("2020-01"),
          title: "Founder",
        }),
        job({
          employerName: "Advised Co",
          providerCompanyId: "11",
          sourceIndex: 1,
          startDate: month("2022-01"),
          title: "Advisor",
        }),
      ]),
      asOf,
    );
    expect(facts.employerCount).toBe(2);
    const current = facts.stints.find(
      (stint) => stint.ordinal === facts.currentStintOrdinal,
    );
    expect(current?.employerName).toBe("Advised Co");
    expect(facts.monthsAtCurrentEmployer).toBe(57);
    expect(facts.stints.map((stint) => stint.employerName)).toEqual([
      "Founded Co",
      "Advised Co",
    ]);
  });

  it("keeps the earlier array position on an exact tie of current starts", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "First",
          providerCompanyId: "10",
          startDate: month("2022-01"),
        }),
        job({
          employerName: "Second",
          providerCompanyId: "11",
          sourceIndex: 1,
          startDate: month("2022-01"),
        }),
      ]),
      asOf,
    );
    const current = facts.stints.find(
      (stint) => stint.ordinal === facts.currentStintOrdinal,
    );
    expect(current?.employerName).toBe("First");
  });

  it("falls back to the first current job when none has a start", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ employerName: "A", providerCompanyId: "10" }),
        job({ employerName: "B", providerCompanyId: "11", sourceIndex: 1 }),
      ]),
      asOf,
    );
    const current = facts.stints.find(
      (stint) => stint.ordinal === facts.currentStintOrdinal,
    );
    expect(current?.employerName).toBe("A");
    expect(facts.monthsAtCurrentEmployer).toBeNull();
    expect(facts.monthsInCurrentTitle).toBeNull();
    expect(facts.promotedIntoCurrentTitleHeuristic).toBeNull();
    expect(facts.titleChangesAtCurrentEmployer).toBe(0);
  });

  it("keeps a job with no start as a stint and gives it no figure", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "Dated",
          providerCompanyId: "10",
          startDate: month("2020-01"),
        }),
        job({
          employerName: "Undated",
          providerCompanyId: "11",
          source: "past",
          title: "Analyst",
        }),
      ]),
      asOf,
    );
    const undated = facts.stints.find(
      (stint) => stint.employerName === "Undated",
    );
    expect(undated).toMatchObject({
      isCurrent: false,
      spanOrdinal: 2,
      spanStartMonth: null,
      startMonth: null,
      startPrecision: null,
    });
    expect(facts.stints).toHaveLength(2);
    expect(facts.monthsAtCurrentEmployer).toBe(81);
  });

  it("stores a year as a year and a day as its month", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: day("2024-03-17") }),
        job({
          endDate: year("2020"),
          source: "past",
          startDate: year("2015"),
          title: "Analyst",
        }),
      ]),
      asOf,
    );
    const past = facts.stints.find((stint) => stint.source === "past");
    expect(past).toMatchObject({
      endMonth: "2020-01-01",
      endPrecision: "year",
      startMonth: "2015-01-01",
      startPrecision: "year",
    });
    const current = facts.stints.find((stint) => stint.source === "current");
    expect(current).toMatchObject({
      startMonth: "2024-03-01",
      startPrecision: "month",
    });
  });

  it("does not treat a past job without an end as current", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "Now",
          providerCompanyId: "10",
          startDate: month("2024-01"),
        }),
        job({
          employerName: "Then",
          providerCompanyId: "11",
          source: "past",
          startDate: month("2019-01"),
        }),
      ]),
      asOf,
    );
    const then = facts.stints.find((stint) => stint.employerName === "Then");
    expect(then).toMatchObject({
      endMonth: null,
      isCurrent: false,
      spanEndMonth: null,
      spanIsCurrent: false,
    });
  });

  it("ends a span at the latest end only when every job has one", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "Now",
          providerCompanyId: "99",
          startDate: month("2024-01"),
        }),
        job({
          endDate: month("2021-06"),
          source: "past",
          sourceIndex: 0,
          startDate: month("2019-01"),
          title: "Analyst",
        }),
        job({
          endDate: month("2022-12"),
          source: "past",
          sourceIndex: 1,
          startDate: month("2021-06"),
          title: "Senior Analyst",
        }),
      ]),
      asOf,
    );
    const spanOne = facts.stints.filter(
      (stint) => stint.providerCompanyId === "1",
    );
    expect(spanOne).toHaveLength(2);
    expect(new Set(spanOne.map((stint) => stint.spanEndMonth))).toEqual(
      new Set(["2022-12-01"]),
    );
    expect(spanOne.every((stint) => !stint.spanIsCurrent)).toBe(true);
  });

  it("folds a boomerang employer into one span with the earliest start", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "Gamma",
          providerCompanyId: "30",
          startDate: month("2023-01"),
        }),
        job({
          endDate: month("2017-01"),
          source: "past",
          sourceIndex: 0,
          startDate: month("2015-01"),
        }),
        job({
          employerName: "Beta",
          endDate: month("2019-01"),
          providerCompanyId: "20",
          source: "past",
          sourceIndex: 1,
          startDate: month("2017-01"),
        }),
        job({
          endDate: month("2021-01"),
          source: "past",
          sourceIndex: 2,
          startDate: month("2019-01"),
          title: "Senior Software Engineer",
        }),
      ]),
      asOf,
    );
    expect(facts.employerCount).toBe(3);
    expect(
      facts.stints.map((stint) => [
        stint.employerName,
        stint.spanOrdinal,
        stint.titleOrdinal,
      ]),
    ).toEqual([
      ["Acme", 1, 1],
      ["Acme", 1, 2],
      ["Beta", 2, 1],
      ["Gamma", 3, 1],
    ]);
    expect(
      new Set(
        facts.stints
          .filter((stint) => stint.employerName === "Acme")
          .map((stint) => stint.spanStartMonth),
      ),
    ).toEqual(new Set(["2015-01-01"]));
  });

  it("makes a job with no employer its own span and does not count it", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: null,
          providerCompanyId: null,
          startDate: month("2024-01"),
        }),
        job({
          employerName: null,
          providerCompanyId: null,
          source: "past",
          startDate: month("2020-01"),
        }),
      ]),
      asOf,
    );
    expect(facts.employerCount).toBe(0);
    expect(facts.stints.map((stint) => stint.spanOrdinal)).toEqual([1, 2]);
    expect(facts.currentStintOrdinal).toBe(2);
  });

  it("groups by lower-cased employer name when there is no provider id", () => {
    const facts = buildPersonCareerFacts(
      history(
        [
          job({
            employerName: "Acme Corp",
            providerCompanyId: null,
            startDate: month("2022-01"),
          }),
          job({
            employerName: " ACME corp ",
            providerCompanyId: null,
            source: "past",
            startDate: month("2020-01"),
          }),
        ],
        { provider: "exa", schemaVersion: 5 },
      ),
      asOf,
    );
    expect(facts.employerCount).toBe(1);
    expect(new Set(facts.stints.map((stint) => stint.spanOrdinal))).toEqual(
      new Set([1]),
    );
  });

  it("gives no month figure for an implausible or future start", () => {
    const ancient = buildPersonCareerFacts(
      history([job({ startDate: year("1900") })]),
      asOf,
    );
    expect(ancient.monthsAtCurrentEmployer).toBeNull();
    expect(ancient.monthsInCurrentTitle).toBeNull();
    const future = buildPersonCareerFacts(
      history([job({ startDate: month("2027-03") })]),
      asOf,
    );
    expect(future.monthsAtCurrentEmployer).toBeNull();
    expect(future.stints[0]?.startMonth).toBe("2027-03-01");
  });

  it("reads a date the stored columns cannot hold as missing", () => {
    const facts = buildPersonCareerFacts(
      history([job({ startDate: year("2101") })]),
      asOf,
    );
    expect(facts.stints[0]?.startMonth).toBeNull();
  });

  it("states function and seniority from the title", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({
          employerName: "A",
          providerCompanyId: "10",
          title: "Chief of Staff to the CEO",
        }),
        job({
          employerName: "B",
          providerCompanyId: "11",
          source: "past",
          title: "Wizard",
        }),
        job({
          employerName: "C",
          providerCompanyId: "12",
          source: "past",
          sourceIndex: 1,
          title: "Head of Engineering",
        }),
      ]),
      asOf,
    );
    const byEmployer = (name: string) =>
      facts.stints.find((stint) => stint.employerName === name);
    expect(byEmployer("A")).toMatchObject({
      functionKey: "operations",
      seniorityMax: "executive",
      seniorityMin: "executive",
    });
    expect(byEmployer("B")).toMatchObject({
      functionKey: "other",
      seniorityMax: "unknown",
      seniorityMin: "unknown",
    });
    expect(byEmployer("C")).toMatchObject({
      seniorityMax: "executive",
      seniorityMin: "manager",
    });
  });

  it("builds nothing for an empty history", () => {
    const facts = buildPersonCareerFacts(history([]), asOf);
    expect(facts).toMatchObject({
      buildStatus: "built",
      currentStintOrdinal: null,
      employerCount: 0,
      monthsAtCurrentEmployer: null,
      promotedIntoCurrentTitleHeuristic: null,
      promotionsAtCurrentEmployerHeuristic: null,
      titleChangesAtCurrentEmployer: null,
    });
    expect(facts.stints).toEqual([]);
  });

  it("has no current figure when the profile lists no current job", () => {
    const facts = buildPersonCareerFacts(
      history([job({ source: "past", startDate: month("2020-01") })]),
      asOf,
    );
    expect(facts.currentStintOrdinal).toBeNull();
    expect(facts.monthsAtCurrentEmployer).toBeNull();
    expect(facts.titleChangesAtCurrentEmployer).toBeNull();
    expect(facts.employerCount).toBe(1);
  });

  it("carries the truncated flag", () => {
    expect(
      buildPersonCareerFacts(history([], { truncated: true }), asOf)
        .historyTruncated,
    ).toBe(true);
    expect(
      buildPersonCareerFacts(history([], { truncated: null }), asOf)
        .historyTruncated,
    ).toBeNull();
  });

  it("orders unknown-start jobs after dated ones within a span", () => {
    const facts = buildPersonCareerFacts(
      history([
        job({ startDate: month("2022-01"), title: "Senior Engineer" }),
        job({ source: "past", sourceIndex: 0, title: "Undated Role" }),
        job({
          endDate: month("2022-01"),
          source: "past",
          sourceIndex: 1,
          startDate: month("2020-01"),
          title: "Engineer",
        }),
      ]),
      asOf,
    );
    expect(facts.stints.map((stint) => stint.title)).toEqual([
      "Engineer",
      "Senior Engineer",
      "Undated Role",
    ]);
    expect(facts.titleChangesAtCurrentEmployer).toBe(1);
  });
});

describe("unreadablePersonCareerFacts", () => {
  it("has no stint and no figure", () => {
    expect(unreadablePersonCareerFacts()).toEqual({
      buildStatus: "unreadable",
      currentStintOrdinal: null,
      employerCount: 0,
      historyTruncated: null,
      monthsAtCurrentEmployer: null,
      monthsInCurrentTitle: null,
      monthsSinceLastTitleChange: null,
      promotedIntoCurrentTitleHeuristic: null,
      promotionsAtCurrentEmployerHeuristic: null,
      stints: [],
      titleChangesAtCurrentEmployer: null,
    });
  });
});

function entry(overrides: Record<string, unknown> = {}) {
  return {
    employerDomain: null,
    employerName: "Acme",
    endDate: null,
    providerCompanyId: "123",
    startDate: { precision: "month", value: "2020-01" },
    title: "Engineer",
    ...overrides,
  };
}

function claim(overrides: Record<string, unknown> = {}) {
  return {
    currentEmployment: [entry()],
    evidence: {
      currentOmittedByLimitCount: null,
      currentReceivedCount: null,
      employmentTruncated: false,
      pastOmittedByLimitCount: null,
      pastReceivedCount: null,
    },
    pastEmployment: [],
    provider: "crust",
    schemaVersion: 4,
    ...overrides,
  };
}

describe("readCareerHistory", () => {
  it("reads a Crustdata v4 history", () => {
    const read = readCareerHistory(
      claim({
        currentEmployment: [entry({ employerDomain: "acme.com" })],
        pastEmployment: [entry({ providerCompanyId: "9" })],
      }),
    );
    expect(read?.provider).toBe("crust");
    expect(read?.schemaVersion).toBe(4);
    expect(read?.truncated).toBe(false);
    expect(read?.jobs).toHaveLength(2);
    expect(read?.jobs[0]).toMatchObject({
      employerDomain: "acme.com",
      providerCompanyId: "123",
      source: "current",
      sourceIndex: 0,
    });
    expect(read?.jobs[1]).toMatchObject({ source: "past", sourceIndex: 0 });
  });

  it("reads an Exa history with a text company id and no evidence", () => {
    const read = readCareerHistory(
      claim({
        currentEmployment: [entry({ providerCompanyId: "exa-company-1" })],
        evidence: null,
        provider: "exa",
        schemaVersion: 5,
      }),
    );
    expect(read?.truncated).toBe(false);
    expect(read?.jobs[0]?.providerCompanyId).toBe("exa-company-1");
  });

  it("reads v4 truncation from its flag", () => {
    const flagged = (employmentTruncated: boolean | null) =>
      readCareerHistory(
        claim({
          evidence: {
            currentOmittedByLimitCount: null,
            currentReceivedCount: null,
            employmentTruncated,
            pastOmittedByLimitCount: null,
            pastReceivedCount: null,
          },
        }),
      )?.truncated;
    expect(flagged(true)).toBe(true);
    expect(flagged(false)).toBe(false);
    expect(flagged(null)).toBeNull();
  });

  it("reads v3 truncation from the counts", () => {
    const counts = (evidence: Record<string, number | null>) =>
      readCareerHistory(
        claim({
          evidence: { employmentTruncated: null, ...evidence },
          schemaVersion: 3,
        }),
      )?.truncated;
    const known = {
      currentOmittedByLimitCount: 0,
      currentReceivedCount: 3,
      pastOmittedByLimitCount: 0,
      pastReceivedCount: 4,
    };
    expect(counts(known)).toBe(false);
    expect(counts({ ...known, pastOmittedByLimitCount: 2 })).toBe(true);
    expect(
      counts({
        ...known,
        currentReceivedCount: null,
        currentOmittedByLimitCount: null,
      }),
    ).toBeNull();
  });

  it("is unreadable for anything that is not the projection", () => {
    expect(readCareerHistory(null)).toBeNull();
    expect(readCareerHistory([])).toBeNull();
    expect(readCareerHistory("history")).toBeNull();
    expect(readCareerHistory({ ...claim(), fullName: "PRIVATE" })).toBeNull();
    expect(
      readCareerHistory({ ...claim(), pastEmployment: undefined }),
    ).toBeNull();
    expect(
      readCareerHistory(
        claim({ currentEmployment: [{ ...entry(), location: "PRIVATE" }] }),
      ),
    ).toBeNull();
    expect(readCareerHistory(claim({ currentEmployment: "none" }))).toBeNull();
    expect(readCareerHistory(claim({ currentEmployment: [null] }))).toBeNull();
    expect(
      readCareerHistory(claim({ currentEmployment: [entry({ title: 7 })] })),
    ).toBeNull();
    expect(
      readCareerHistory(
        claim({ currentEmployment: [entry({ providerCompanyId: 123 })] }),
      ),
    ).toBeNull();
    expect(
      readCareerHistory(claim({ evidence: { employmentTruncated: "yes" } })),
    ).toBeNull();
    expect(readCareerHistory(claim({ evidence: null }))).toBeNull();
  });

  it("is unreadable when the provider and schema version disagree", () => {
    expect(readCareerHistory(claim({ provider: "exa" }))).toBeNull();
    expect(readCareerHistory(claim({ schemaVersion: 5 }))).toBeNull();
    expect(
      readCareerHistory(claim({ provider: "crust", schemaVersion: 2 })),
    ).toBeNull();
    expect(
      readCareerHistory(
        claim({ evidence: null, provider: "exa", schemaVersion: 4 }),
      ),
    ).toBeNull();
    expect(
      readCareerHistory(claim({ provider: "exa", schemaVersion: 5 })),
    ).toBeNull();
  });

  it("is unreadable with more than twenty jobs in one source", () => {
    const many = Array.from({ length: 21 }, () => entry());
    expect(readCareerHistory(claim({ currentEmployment: many }))).toBeNull();
    expect(
      readCareerHistory(claim({ currentEmployment: many.slice(0, 20) })),
    ).not.toBeNull();
  });

  it("drops an invalid date to null and keeps the job", () => {
    const read = readCareerHistory(
      claim({
        currentEmployment: [
          entry({
            endDate: { precision: "day", value: "2020-02-31" },
            startDate: { precision: "month", value: "2020-13" },
          }),
          entry({ startDate: "2020-01" }),
          entry({ startDate: { precision: "year", value: "2101" } }),
        ],
      }),
    );
    expect(read?.jobs).toHaveLength(3);
    for (const entryRead of read?.jobs ?? []) {
      expect(entryRead.startDate).toBeNull();
      expect(entryRead.endDate).toBeNull();
    }
  });

  it("keeps an Exa company id up to 200 characters", () => {
    const read = readCareerHistory(
      claim({
        currentEmployment: [
          entry({ providerCompanyId: "e".repeat(200) }),
          entry({ providerCompanyId: "e".repeat(201) }),
        ],
        evidence: null,
        provider: "exa",
        schemaVersion: 5,
      }),
    );
    expect(read?.jobs[0]?.providerCompanyId).toBe("e".repeat(200));
    expect(read?.jobs[1]?.providerCompanyId).toBeNull();
  });

  it("keeps a Crustdata company id only in its stored form", () => {
    const ids = (values: readonly (string | null)[]) =>
      readCareerHistory(
        claim({
          currentEmployment: values.map((value) =>
            entry({ providerCompanyId: value }),
          ),
        }),
      )?.jobs.map((read) => read.providerCompanyId);
    expect(
      ids(["123", "0123", "12a", "", null, "9".repeat(19), "9".repeat(20)]),
    ).toEqual(["123", null, null, null, null, "9".repeat(19), null]);
  });

  it("keeps an employer domain only when it is canonical", () => {
    const domains = (values: readonly (string | null)[]) =>
      readCareerHistory(
        claim({
          currentEmployment: values.map((value) =>
            entry({ employerDomain: value }),
          ),
        }),
      )?.jobs.map((read) => read.employerDomain);
    expect(
      domains([
        "acme.com",
        "ACME.com",
        "https://acme.com",
        "eu.acme.com",
        "localhost",
        null,
      ]),
    ).toEqual(["acme.com", null, null, "eu.acme.com", null, null]);
  });

  it("trims text and reads blank or over-long text as missing", () => {
    const read = readCareerHistory(
      claim({
        currentEmployment: [
          entry({ employerName: "  Acme  ", title: "   " }),
          entry({ employerName: "x".repeat(301) }),
        ],
      }),
    );
    expect(read?.jobs[0]).toMatchObject({ employerName: "Acme", title: null });
    expect(read?.jobs[1]?.employerName).toBeNull();
  });

  it("states the keys the claim door must project", () => {
    expect(careerHistoryClaimKeys.history).toEqual(Object.keys(claim()).sort());
    expect(careerHistoryClaimKeys.entry).toEqual(Object.keys(entry()).sort());
  });
});
