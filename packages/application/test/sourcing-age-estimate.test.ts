import { describe, expect, it } from "vitest";

import type { PartialCalendarDate } from "@provena/domain";

import { sourcingAgeEstimateRules } from "../src/sourcing-age-estimate-rules.ts";
import {
  calendarYearOf,
  classifySchoolEntry,
  earliestEmploymentStartYear,
  estimateAge,
  graduationYear,
  selectFirstDegreeEntry,
} from "../src/sourcing-age-estimate.ts";
import { readProfile } from "../src/sourcing-profile-facts.ts";

const asOf: PartialCalendarDate = { precision: "day", value: "2026-01-01" };

type School = {
  degree?: string | null;
  end?: number | null;
  name?: string;
  start?: number | null;
};

function schoolJson(school: School) {
  const dated = (year: number | null | undefined) =>
    year === null || year === undefined
      ? null
      : { precision: "year", value: String(year) };
  return {
    degree: school.degree ?? null,
    endDate: dated(school.end),
    name: school.name ?? "Example State University",
    startDate: dated(school.start),
  };
}

function profile(
  schools: readonly School[],
  jobs: readonly string[] = [],
  past = true,
) {
  const entries = jobs.map((start, index) => ({
    companyId: 10 + index,
    employerName: `Employer ${String(index)}`,
    endDate: null,
    startDate: {
      precision: start.length === 4 ? "year" : "month",
      value: start,
    },
    title: "Engineer",
  }));
  return readProfile({
    currentEmployment: past ? [] : entries,
    pastEmployment: past ? entries : [],
    schools: schools.map(schoolJson),
  });
}

function level(degree: string | null, name = "Example State University") {
  return classifySchoolEntry({
    degree,
    endDate: null,
    name,
    startDate: null,
  });
}

describe("classifySchoolEntry", () => {
  it.each([
    "Bachelor of Science",
    "Bachelor's degree",
    "BA, Economics",
    "B.S.",
    "B.Tech",
    "B Tech",
    "BEng",
    "bs",
    "undergraduate studies",
    "Bachelor of Medicine, Bachelor of Surgery (MBBS)",
    "BS/MS",
  ])("reads %j as undergraduate", (degree) => {
    expect(level(degree)).toBe("undergraduate");
  });

  it.each([
    "Master of Science",
    "MBA",
    "M.S.",
    "Ph.D.",
    "Juris Doctor",
    "ma",
    "Postgraduate Diploma",
  ])("reads %j as postgraduate", (degree) => {
    expect(level(degree)).toBe("postgraduate");
  });

  it.each([
    "High School Diploma",
    "International Baccalaureate",
    "Baccalauréat",
    "A-Levels",
  ])("reads degree %j as high school", (degree) => {
    expect(level(degree)).toBe("high_school");
  });

  it("reads an unlabelled high-school name as high school", () => {
    expect(level(null, "Lincoln High School")).toBe("high_school");
    expect(level(null, "Lycée Exemple")).toBe("high_school");
  });

  it.each([
    "Associate of Arts",
    "Certificate in how to be a leader",
    "Diploma",
  ])("reads %j as other", (degree) => {
    expect(level(degree)).toBe("other");
  });

  it("reads an unlabelled university as unknown", () => {
    expect(level(null)).toBe("unknown");
  });
});

describe("estimateAge", () => {
  const cases: readonly {
    name: string;
    schools: readonly School[];
    jobs?: readonly string[];
    expected: { age: number; basis: string } | null;
  }[] = [
    {
      expected: { age: 26, basis: "degree_start" },
      name: "1 bachelor's with both years",
      schools: [{ degree: "Bachelor of Science", end: 2022, start: 2018 }],
    },
    {
      expected: { age: 26, basis: "degree_end" },
      name: "2 bachelor's with an end year only",
      schools: [{ degree: "BA, Economics", end: 2022 }],
    },
    {
      expected: { age: 26, basis: "degree_start" },
      name: "3 bachelor's with a start year only",
      schools: [{ degree: "B.Tech", start: 2018 }],
    },
    {
      expected: { age: 26, basis: "degree_start" },
      name: "4 a single entry with no degree text",
      schools: [{ end: 2022, start: 2018 }],
    },
    {
      expected: { age: 24, basis: "first_job" },
      jobs: ["2024-07"],
      name: "5 master's only, later first job",
      schools: [{ degree: "Master of Science", end: 2024, start: 2022 }],
    },
    {
      expected: null,
      name: "6 MBA only and no dated job",
      schools: [{ degree: "MBA", end: 2024, start: 2022 }],
    },
    {
      expected: { age: 28, basis: "degree_start" },
      name: "7 an earlier no-degree entry anchors before a master's",
      schools: [
        { degree: "MS", end: 2024, start: 2022 },
        { end: 2020, start: 2016 },
      ],
    },
    {
      expected: null,
      name: "8 a no-degree entry in the same years as the master's",
      schools: [
        { degree: "MS", end: 2024, start: 2022 },
        { end: 2024, start: 2022 },
      ],
    },
    {
      expected: null,
      name: "9 a no-degree entry after the master's",
      schools: [{ degree: "MS", end: 2020, start: 2018 }, { end: 2023 }],
    },
    {
      expected: { age: 26, basis: "high_school" },
      name: "10 high school only",
      schools: [{ end: 2018, name: "Lincoln High School" }],
    },
    {
      expected: { age: 29, basis: "degree_start" },
      name: "11 the degree beats high school",
      schools: [
        { end: 2014, name: "Lincoln High School" },
        { degree: "BS", end: 2019, start: 2015 },
      ],
    },
    {
      expected: null,
      name: "12 a high-school start year alone is not usable",
      schools: [{ name: "Lincoln High School", start: 2014 }],
    },
    {
      expected: { age: 28, basis: "first_job" },
      jobs: ["2020-06"],
      name: "13 no schools, earliest job",
      schools: [],
    },
    {
      expected: null,
      name: "14 no dated school and no dated job",
      schools: [{ degree: "BS" }],
    },
    {
      expected: { age: 20, basis: "degree_start" },
      name: "15 a degree in progress",
      schools: [{ degree: "BS", end: 2028, start: 2024 }],
    },
    {
      expected: { age: 20, basis: "degree_end" },
      name: "16 a future end year only",
      schools: [{ degree: "BS", end: 2028 }],
    },
    {
      expected: { age: 28, basis: "first_job" },
      jobs: ["2020"],
      name: "18 an implausible degree start falls through to the first job",
      schools: [{ degree: "BS", start: 2035 }],
    },
    {
      expected: { age: 28, basis: "degree_start" },
      name: "19 a transfer: the earliest bachelor's wins",
      schools: [
        { degree: "BS", end: 2018, start: 2016 },
        { degree: "BS", end: 2020, start: 2018 },
      ],
    },
    {
      expected: { age: 28, basis: "degree_start" },
      name: "20 a joint BS/MS anchors as the bachelor's",
      schools: [{ degree: "BS/MS", end: 2021, start: 2016 }],
    },
    {
      expected: { age: 32, basis: "first_job" },
      jobs: ["2010"],
      name: "21 the work-history floor binds",
      schools: [{ degree: "BS", start: 2023 }],
    },
    {
      expected: { age: 26, basis: "degree_start" },
      jobs: ["2017"],
      name: "22 the floor does not bind at 17 on the first job",
      schools: [{ degree: "BS", start: 2018 }],
    },
    {
      expected: { age: 23, basis: "first_job" },
      jobs: ["2019"],
      name: "23 the floor binds by one year for a job at 15",
      schools: [{ degree: "BS", start: 2022 }],
    },
    {
      expected: { age: 27, basis: "first_job" },
      jobs: ["2021"],
      name: "24 an associate degree is not an anchor",
      schools: [{ degree: "Associate of Arts", end: 2020, start: 2018 }],
    },
    {
      expected: { age: 26, basis: "degree_start" },
      name: "25 a lower-case abbreviation leads the text",
      schools: [{ degree: "bs", end: 2022, start: 2018 }],
    },
    {
      expected: null,
      name: "26 a lower-case be mid-text is not a bachelor's",
      schools: [{ degree: "Certificate in how to be a leader", start: 2018 }],
    },
    {
      expected: { age: 26, basis: "degree_start" },
      name: "27 a v2 entry with dates and no degree key",
      schools: [{ end: 2022, start: 2018 }],
    },
  ];

  it.each(cases)("$name", ({ expected, jobs, schools }) => {
    expect(estimateAge(profile(schools, jobs ?? []), asOf)).toEqual(expected);
  });

  it("28 a v1 entry with no dates falls through to the first job", () => {
    const v1 = readProfile({
      pastEmployment: [
        {
          companyId: 1,
          employerName: "A",
          endDate: null,
          startDate: { precision: "year", value: "2020" },
          title: "Engineer",
        },
      ],
      schools: [{ name: "Example State University" }],
    });
    expect(estimateAge(v1, asOf)).toEqual({ age: 28, basis: "first_job" });
  });

  it("31 empty employment arrays and no schools give no estimate", () => {
    expect(
      estimateAge(
        readProfile({ currentEmployment: [], pastEmployment: [], schools: [] }),
        asOf,
      ),
    ).toBeNull();
  });

  it("reads a job in the current array as well as the past array", () => {
    expect(estimateAge(profile([], ["2020-06"], false), asOf)).toEqual({
      age: 28,
      basis: "first_job",
    });
  });

  it("never implies an age under 16 at the earliest recorded job", () => {
    const rules = sourcingAgeEstimateRules;
    for (let start = 2000; start <= 2025; start += 1) {
      for (let job = 1995; job <= 2025; job += 1) {
        const estimate = estimateAge(
          profile([{ degree: "BS", start }], [String(job)]),
          asOf,
        );
        if (estimate === null) continue;
        expect(estimate.age).toBeGreaterThanOrEqual(
          2026 - job + rules.minimumAgeAtFirstJob,
        );
      }
    }
  });

  it("skips an anchor implying age 9 or 150 and uses the next rule", () => {
    expect(
      estimateAge(profile([{ degree: "BS", start: 2035 }], ["2018"]), asOf),
    ).toEqual({ age: 30, basis: "first_job" });
    expect(
      estimateAge(profile([{ degree: "BS", start: 1850 }], ["2018"]), asOf),
    ).toEqual({ age: 30, basis: "first_job" });
    expect(
      estimateAge(profile([{ degree: "BS", start: 2035 }]), asOf),
    ).toBeNull();
  });

  it("does not rescue an implausible school anchor with the floor", () => {
    // Age 9 from the degree would be raised to 16-at-job by the floor, but the
    // plausibility check runs first.
    expect(
      estimateAge(profile([{ degree: "BS", start: 2035 }], ["2020"]), asOf),
    ).toEqual({ age: 28, basis: "first_job" });
  });

  it("is deterministic and shifts by the as-of year difference", () => {
    const person = profile([{ degree: "BS", end: 2022, start: 2018 }]);
    expect(estimateAge(person, asOf)).toEqual(estimateAge(person, asOf));
    const later = estimateAge(person, {
      precision: "day",
      value: "2030-06-01",
    });
    expect(later!.age - estimateAge(person, asOf)!.age).toBe(4);
  });
});

describe("graduationYear and the first-degree entry", () => {
  it.each([
    {
      expected: 2022,
      name: "1",
      schools: [{ degree: "Bachelor of Science", end: 2022, start: 2018 }],
    },
    {
      expected: 2022,
      name: "2",
      schools: [{ degree: "BA, Economics", end: 2022 }],
    },
    { expected: null, name: "3", schools: [{ degree: "B.Tech", start: 2018 }] },
    { expected: 2022, name: "4", schools: [{ end: 2022, start: 2018 }] },
    {
      expected: null,
      name: "5",
      schools: [{ degree: "Master of Science", end: 2024, start: 2022 }],
    },
    {
      expected: null,
      name: "6",
      schools: [{ degree: "MBA", end: 2024, start: 2022 }],
    },
    {
      expected: 2020,
      name: "7",
      schools: [
        { degree: "MS", end: 2024, start: 2022 },
        { end: 2020, start: 2016 },
      ],
    },
    {
      expected: null,
      name: "8",
      schools: [
        { degree: "MS", end: 2024, start: 2022 },
        { end: 2024, start: 2022 },
      ],
    },
    {
      expected: null,
      name: "9",
      schools: [{ degree: "MS", end: 2020, start: 2018 }, { end: 2023 }],
    },
    {
      expected: null,
      name: "10",
      schools: [{ end: 2018, name: "Lincoln High School" }],
    },
    {
      expected: 2028,
      name: "15",
      schools: [{ degree: "BS", end: 2028, start: 2024 }],
    },
    { expected: 2028, name: "16", schools: [{ degree: "BS", end: 2028 }] },
    { expected: 2026, name: "17", schools: [{ degree: "BS", end: 2026 }] },
    {
      expected: 2018,
      name: "19",
      schools: [
        { degree: "BS", end: 2018, start: 2016 },
        { degree: "BS", end: 2020, start: 2018 },
      ],
    },
    {
      expected: 2021,
      name: "20",
      schools: [{ degree: "BS/MS", end: 2021, start: 2016 }],
    },
  ])("row $name", ({ expected, schools }) => {
    expect(graduationYear(profile(schools))).toBe(expected);
  });

  it("selects the earliest dated entry and returns null when none qualifies", () => {
    expect(selectFirstDegreeEntry(profile([]))).toBeNull();
    expect(
      selectFirstDegreeEntry(
        profile([{ degree: "BS", end: 2022, name: "A", start: 2018 }]),
      )?.name,
    ).toBe("A");
  });
});

describe("helpers and constants", () => {
  it("reads calendar years and earliest employment start", () => {
    expect(calendarYearOf({ precision: "month", value: "2019-07" })).toBe(2019);
    expect(calendarYearOf({ precision: "year", value: "bad" })).toBeNull();
    expect(earliestEmploymentStartYear(profile([], ["2021-03", "2018"]))).toBe(
      2018,
    );
    expect(earliestEmploymentStartYear(profile([]))).toBeNull();
  });

  it("pins the fixed ages", () => {
    expect(sourcingAgeEstimateRules).toEqual({
      ageAtFirstDegreeEnd: 22,
      ageAtFirstDegreeStart: 18,
      ageAtFirstJob: 22,
      ageAtHighSchoolEnd: 18,
      maximumPlausibleAge: 100,
      minimumAgeAtFirstJob: 16,
      minimumPlausibleAge: 14,
    });
    expect(Object.isFrozen(sourcingAgeEstimateRules)).toBe(true);
  });
});
