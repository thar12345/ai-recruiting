import { describe, expect, it } from "vitest";

import {
  sourcingChecklistEvidenceV7Schema,
  sourcingSearchSpecSchema,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import { selectRowsNeedingCompanyFacts } from "../src/sourcing-company-facts-selection.ts";

// PRO-309 (T2): estimated age, years since graduation and years of
// experience are decided in code. As of 2026-01-01 throughout.

const asOfDateUtc = "2026-01-01";
const RAMP = 4242;

const allNullDetail = {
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

type Requirement = Readonly<{
  allowance?: { min: number | null; max: number | null };
  rule: Record<string, unknown>;
}>;

function spec(
  requirements: readonly (Requirement | Record<string, unknown>)[],
  definitions: readonly unknown[] = [],
): SourcingChecklistSpec {
  return sourcingSearchSpecSchema.parse({
    kind: "checklist",
    schemaVersion: 1,
    filters: [
      {
        companyIds: null,
        field: "current_title",
        max: null,
        min: null,
        mode: "include",
        origin: "agent",
        radiusKm: null,
        values: ["Engineer"],
      },
    ],
    ranking: [],
    sort: "stable",
    requirements: requirements.map((entry, index) => {
      const wrapped = "rule" in entry && typeof entry.rule === "object";
      return {
        id: `req-${String(index)}`,
        label: `Requirement ${String(index)}`,
        rule: wrapped ? (entry as Requirement).rule : entry,
        allowance: wrapped
          ? ((entry as Requirement).allowance ?? { min: null, max: null })
          : { min: null, max: null },
        origin: "agent",
      };
    }),
    definitions,
    notes: { assumptions: [], answers: [] },
  }) as SourcingChecklistSpec;
}

type School = {
  degree?: string | null;
  end?: number | null;
  name?: string;
  start?: number | null;
};

type Job = {
  start: string | null;
  companyId?: number;
  end?: string;
  title?: string;
};

function row(
  options: {
    schools?: readonly School[];
    jobs?: readonly Job[];
    truncated?: boolean | null;
  } = {},
) {
  const year = (value: number | null | undefined) =>
    value === null || value === undefined
      ? null
      : { precision: "year", value: String(value) };
  const jobs = options.jobs ?? [];
  return {
    profileJson: {
      ...(options.truncated === undefined || options.truncated === null
        ? {}
        : { collectionEvidence: { employmentTruncated: options.truncated } }),
      currentEmployment: [],
      pastEmployment: jobs.map((job, index) => ({
        companyId: job.companyId ?? 100 + index,
        employerName: `Employer ${String(index)}`,
        endDate:
          job.end === undefined ? null : { precision: "day", value: job.end },
        startDate:
          job.start === null ? null : { precision: "day", value: job.start },
        title: job.title ?? "Engineer",
      })),
      schools: (options.schools ?? []).map((school) => ({
        degree: school.degree ?? null,
        endDate: year(school.end),
        name: school.name ?? "Example State University",
        startDate: year(school.start),
      })),
    },
    providerRank: 1,
  };
}

const school = { kind: "school", values: ["Example State"] };
const failingSchool = { kind: "school", values: ["Nowhere Institute"] };

function evaluate(
  requirements: readonly (Requirement | Record<string, unknown>)[],
  input: Parameters<typeof row>[0] = {},
) {
  const [result] = evaluateSourcingChecklist(spec(requirements), [row(input)], {
    asOfDateUtc,
  });
  return result!;
}

function first(
  rule: Record<string, unknown>,
  input: Parameters<typeof row>[0] = {},
  allowance?: Requirement["allowance"],
) {
  const result = evaluate(
    allowance === undefined ? [rule] : [{ allowance, rule }],
    input,
  );
  return result.checklistEvidence.requirements[0]!;
}

function ageRule(min: number | null, max: number | null) {
  return { kind: "estimated_age", max, min };
}

describe("estimated age evidence", () => {
  it.each([
    {
      basis: "degree_start",
      input: { schools: [{ degree: "BS", end: 2022, start: 2018 }] },
    },
    { basis: "degree_end", input: { schools: [{ degree: "BS", end: 2022 }] } },
    {
      basis: "high_school",
      input: { schools: [{ end: 2018, name: "Lincoln High School" }] },
    },
    { basis: "first_job", input: { jobs: [{ start: "2022-05-01" }] } },
  ])("writes the estimate and the $basis basis", ({ basis, input }) => {
    const result = evaluate([ageRule(null, 30)], input);
    const entry = result.checklistEvidence.requirements[0]!;
    expect(entry.status).toBe("pass");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      ageBasis: basis,
      estimatedAge: 26,
    });
    expect(entry.evidence.estimatedAge).toBe(26);
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result.checklistEvidence)
        .success,
    ).toBe(true);
  });
});

describe("estimated age against bounds", () => {
  const under22 = ageRule(null, 21);

  it.each([
    { age: 21, closeness: 1, start: 2023, status: "pass" },
    { age: 22, closeness: 0.5, start: 2022, status: "near" },
    { age: 23, closeness: 0, start: 2021, status: "fail" },
  ])("under 22 with an estimated $age", ({ closeness, start, status }) => {
    const entry = first(under22, { schools: [{ degree: "BS", start }] });
    expect(entry.status).toBe(status);
    expect(entry.closeness).toBeCloseTo(closeness, 5);
  });

  it.each([
    { age: 20, start: 2024, status: "near" },
    { age: 26, start: 2018, status: "near" },
    { age: 18, start: 2026, status: "fail" },
  ])("21 to 25 with an estimated $age", ({ start, status }) => {
    expect(
      first(ageRule(21, 25), { schools: [{ degree: "BS", start }] }).status,
    ).toBe(status);
  });

  it("lets an explicit allowance override the default", () => {
    const entry = first(
      under22,
      { schools: [{ degree: "BS", start: 2021 }] },
      { min: null, max: 4 },
    );
    expect(entry.closeness).toBeCloseTo(0.5, 5);
  });

  it("is unverified with no dated school or job, and says nothing", () => {
    const entry = first(under22, { schools: [{ degree: "BS" }] });
    expect(entry.status).toBe("unverified");
    expect(entry.closeness).toBeNull();
    expect(entry.evidence).toEqual(allNullDetail);
  });

  it("bands Near-miss when that is the only non-pass, Hidden otherwise", () => {
    const undated = { schools: [{ name: "Example State University" }] };
    expect(evaluate([school, under22], undated).band).toBe("near_miss");
    expect(evaluate([school, failingSchool, under22], undated).band).toBe(
      "hidden",
    );
  });

  it("never anchors on a master's: it uses the first job instead", () => {
    const entry = first(ageRule(null, 40), {
      jobs: [{ start: "2024-07-01" }],
      schools: [{ degree: "Master of Science", end: 2024, start: 2022 }],
    });
    expect(entry.evidence.ageBasis).toBe("first_job");
    expect(entry.evidence.estimatedAge).toBe(24);
  });

  it("raises a mature student's age to 16 at their first job", () => {
    const entry = first(under22, {
      jobs: [{ start: "2010-01-01" }],
      schools: [{ degree: "BS", start: 2023 }],
    });
    expect(entry.status).toBe("fail");
    expect(entry.evidence.estimatedAge).toBe(32);
    expect(entry.evidence.ageBasis).toBe("first_job");
  });
});

describe("estimated age from truncated job history", () => {
  const jobs = [{ start: "2020-01-01" }];

  it("is unverified when a first-job estimate sits within a ceiling", () => {
    const entry = first(ageRule(null, 40), { jobs, truncated: true });
    expect(entry.status).toBe("unverified");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      ageBasis: "first_job",
      estimatedAge: 28,
      truncated: true,
    });
  });

  it("passes a floor that is already met", () => {
    const entry = first(ageRule(25, null), { jobs, truncated: true });
    expect(entry.status).toBe("pass");
    expect(entry.evidence.truncated).toBeNull();
  });

  it("still decides an estimate that is over the ceiling", () => {
    const entry = first(ageRule(null, 21), { jobs, truncated: true });
    expect(entry.status).toBe("fail");
  });

  it("does not apply the lower-bound rule to a school-anchored estimate", () => {
    const entry = first(ageRule(null, 40), {
      schools: [{ degree: "BS", start: 2018 }],
      truncated: true,
    });
    expect(entry.status).toBe("pass");
  });
});

describe("years since graduation", () => {
  const within5 = { kind: "years_since_graduation", max: 5, min: null };
  const atLeast2 = { kind: "years_since_graduation", max: null, min: 2 };
  const graduated = (end: number) => ({
    schools: [{ degree: "BS", end, start: end - 4 }],
  });

  it.each([
    { end: 2021, status: "pass" },
    { end: 2020, status: "near" },
    { end: 2019, status: "fail" },
  ])("at most 5 years, graduated $end", ({ end, status }) => {
    const entry = first(within5, graduated(end));
    expect(entry.status).toBe(status);
    expect(entry.evidence).toEqual({ ...allNullDetail, graduationYear: end });
    if (status === "near") expect(entry.closeness).toBeCloseTo(0.5, 5);
  });

  it("at least 2 years: one year out is a Near-miss, still enrolled fails", () => {
    expect(first(atLeast2, graduated(2025)).status).toBe("near");
    expect(first(atLeast2, graduated(2028)).status).toBe("fail");
  });

  it("counts the current and a future year as zero years and keeps the real year", () => {
    for (const end of [2026, 2028]) {
      const entry = first(within5, graduated(end));
      expect(entry.status).toBe("pass");
      expect(entry.evidence.graduationYear).toBe(end);
    }
  });

  it.each([
    {
      name: "no end year",
      input: { schools: [{ degree: "BS", start: 2018 }] },
    },
    {
      name: "a grad-school-only profile",
      input: { schools: [{ degree: "MBA", end: 2024, start: 2022 }] },
    },
    {
      name: "a high-school-only profile",
      input: { schools: [{ end: 2018, name: "Lincoln High School" }] },
    },
  ])("is unverified with $name", ({ input }) => {
    const entry = first(within5, input);
    expect(entry.status).toBe("unverified");
    expect(entry.evidence).toEqual(allNullDetail);
  });
});

describe("years of experience", () => {
  const atLeast3 = { kind: "years_of_experience", max: null, min: 3 };
  const atMost5 = { kind: "years_of_experience", max: 5, min: null };
  const spanning = (start: string) => ({ jobs: [{ start }] });

  it("fails a person whose dated career span is zero", () => {
    const entry = first(atLeast3, spanning("2026-01-01"));
    expect(entry.status).toBe("fail");
    expect(entry.closeness).toBe(0);
  });

  it("gives a Near-miss for 30 months and writes months and years", () => {
    const entry = first(atLeast3, spanning("2023-07-01"));
    expect(entry.status).toBe("near");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      months: 30,
      years: 2.5,
    });
  });

  it("reads 72 months against a ceiling of 5 as a Near-miss", () => {
    const entry = first(atMost5, spanning("2020-01-01"));
    expect(entry.status).toBe("near");
    expect(entry.closeness).toBeCloseTo(0.5, 5);
  });

  it("is unverified for a floor shortfall in truncated history", () => {
    const entry = first(atLeast3, {
      ...spanning("2024-01-01"),
      truncated: true,
    });
    expect(entry.status).toBe("unverified");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      months: 24,
      truncated: true,
      years: 2,
    });
  });

  it("still passes a floor met by truncated history", () => {
    const entry = first(atLeast3, {
      ...spanning("2022-01-01"),
      truncated: true,
    });
    expect(entry.status).toBe("pass");
    expect(entry.evidence.truncated).toBeNull();
  });

  it("fails a ceiling already exceeded by truncated history", () => {
    expect(
      first(atMost5, { ...spanning("2016-01-01"), truncated: true }).status,
    ).toBe("fail");
  });

  it("is unverified for a ceiling that truncated history cannot confirm", () => {
    expect(
      first(atMost5, { ...spanning("2022-01-01"), truncated: true }).status,
    ).toBe("unverified");
  });

  it("does not treat unknown truncation as truncated", () => {
    const entry = first(atLeast3, {
      ...spanning("2024-01-01"),
      truncated: null,
    });
    expect(entry.status).toBe("fail");
  });

  it("is unverified with no dated employment", () => {
    const entry = first(atLeast3, { jobs: [{ start: null }] });
    expect(entry.status).toBe("unverified");
    expect(entry.evidence).toEqual(allNullDetail);
  });

  it("never reads an empty known history as zero years", () => {
    for (const rule of [atLeast3, atMost5]) {
      const entry = first(rule, { jobs: [], truncated: false });
      expect(entry.status).toBe("unverified");
      expect(entry.evidence).toEqual(allNullDetail);
    }
  });
});

describe("years of experience counts professional work", () => {
  const oneToFour = { kind: "years_of_experience", max: 4, min: 1 };
  const bachelors2018To2022 = [{ degree: "BS", end: 2022, start: 2018 }];

  it("ignores internships and student jobs, so an early-career SDR passes 1 to 4 years", () => {
    const entry = first(oneToFour, {
      jobs: [
        {
          end: "2018-09-01",
          start: "2018-06-01",
          title: "Summer Property Maintenance",
        },
        { end: "2020-08-01", start: "2020-05-01", title: "Marketing Intern" },
        { end: "2021-12-01", start: "2021-09-01", title: "Co-op Analyst" },
        {
          end: "2022-05-01",
          start: "2021-01-01",
          title: "Student Ambassador (Part-time)",
        },
        {
          start: "2023-07-01",
          title: "Business Development Representative",
        },
      ],
    });
    expect(entry.status).toBe("pass");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      months: 30,
      years: 2.5,
    });
  });

  it("does not count a job held before graduation", () => {
    const entry = first(oneToFour, {
      jobs: [
        { end: "2021-08-01", start: "2019-06-01", title: "Kitchen Staff" },
        { start: "2022-09-01", title: "Sales Development Representative" },
      ],
      schools: bachelors2018To2022,
    });
    // From the end of June 2022 rather than June 2019.
    expect(entry.status).toBe("pass");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      months: 42,
      years: 3.5,
    });
  });

  it("counts a job begun while studying from graduation", () => {
    const entry = first(oneToFour, {
      jobs: [{ start: "2021-01-01", title: "Account Executive" }],
      schools: bachelors2018To2022,
    });
    expect(entry.evidence.months).toBe(42);
  });

  it("counts a job begun after graduation from its own start", () => {
    const entry = first(oneToFour, {
      jobs: [
        { end: "2021-08-01", start: "2021-06-01", title: "Marketing Intern" },
        { start: "2023-07-01", title: "Account Executive" },
      ],
      schools: bachelors2018To2022,
    });
    expect(entry.evidence.months).toBe(30);
  });

  it("does not count a school-age job begun a couple of years before the degree", () => {
    const entry = first(oneToFour, {
      jobs: [
        { end: "2018-06-01", start: "2016-03-01", title: "Cashier" },
        { start: "2022-09-01", title: "Sales Development Representative" },
      ],
      schools: bachelors2018To2022,
    });
    // The cashier job began two years before the degree, so experience counts
    // from graduation in June 2022, not from 2016.
    expect(entry.status).toBe("pass");
    expect(entry.evidence.months).toBe(42);
  });

  it("keeps a mature student's career from before the degree", () => {
    const entry = first(oneToFour, {
      jobs: [{ start: "2010-01-01", title: "Operations Manager" }],
      schools: [{ degree: "BA", end: 2020, start: 2016 }],
    });
    expect(entry.status).toBe("fail");
    expect(entry.evidence.months).toBe(192);
  });

  it("reads a profile with no school data exactly as before", () => {
    const entry = first(oneToFour, {
      jobs: [
        { end: "2021-12-01", start: "2019-01-01", title: "Retail Associate" },
        { start: "2022-01-01", title: "Sales Development Representative" },
      ],
    });
    expect(entry.status).toBe("fail");
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      months: 84,
      years: 7,
    });
  });

  it("still fails a senior career against 1 to 4 years", () => {
    const entry = first(oneToFour, {
      jobs: [
        { end: "2015-12-01", start: "2012-07-01", title: "Software Engineer" },
        { end: "2019-12-01", start: "2016-01-01", title: "Senior Engineer" },
        { start: "2020-01-01", title: "Engineering Manager" },
      ],
      schools: [{ degree: "BS", end: 2012, start: 2008 }],
    });
    expect(entry.status).toBe("fail");
    expect(entry.closeness).toBe(0);
    expect(entry.evidence.months).toBe(162);
  });

  it("reads only student work, or a degree still under way, as zero years", () => {
    expect(
      first(oneToFour, {
        jobs: [{ start: "2025-06-01", title: "Software Engineering Intern" }],
      }).evidence.months,
    ).toBe(0);
    expect(
      first(oneToFour, {
        jobs: [{ start: "2024-09-01", title: "Research Assistant" }],
        schools: [{ degree: "BS", end: 2027, start: 2023 }],
      }).evidence.months,
    ).toBe(0);
  });
});

describe("age and graduation inside groups", () => {
  it("keeps an and group unverified beside a passing sibling", () => {
    const result = evaluate(
      [{ kind: "group", op: "and", rules: [school, ageRule(null, 21)] }],
      { schools: [{ name: "Example State University" }] },
    );
    expect(result.checklistEvidence.requirements[0]!.status).toBe("unverified");
  });

  it("inverts a passing age inside not", () => {
    const result = evaluate(
      [{ kind: "group", op: "not", rules: [ageRule(null, 21)] }],
      { schools: [{ degree: "BS", start: 2023 }] },
    );
    expect(result.checklistEvidence.requirements[0]!.status).toBe("fail");
  });
});

describe("company-facts row selection", () => {
  const definitions = [
    {
      id: "high-growth",
      kind: "company_class" as const,
      name: "High growth",
      predicate: {
        foundedAfter: null,
        fundingStages: null,
        maxHeadcount: null,
        measured: "today" as const,
        minHeadcount: null,
        minHeadcountGrowthPctPerYear: 20,
        minTotalRaisedUsd: 0,
        notAcquired: true,
        notPublic: true,
      },
    },
  ];
  const requirements = [
    ageRule(null, 21),
    {
      kind: "employer_definition",
      quantifier: "any",
      definitionId: "high-growth",
    },
  ];
  const job = [{ companyId: RAMP, start: "2024-01-01" }];

  it("skips a row that fails age and selects one that passes it", () => {
    const checklist = spec(requirements, definitions);
    const failing = row({
      jobs: job,
      schools: [{ degree: "BS", start: 2018 }],
    });
    const passing = {
      ...row({ jobs: job, schools: [{ degree: "BS", start: 2023 }] }),
      providerRank: 2,
    };
    const selection = selectRowsNeedingCompanyFacts(
      checklist,
      [failing, passing],
      asOfDateUtc,
    );
    expect(selection.decidingRows.map((entry) => entry.providerRank)).toEqual([
      2,
    ]);
  });
});
