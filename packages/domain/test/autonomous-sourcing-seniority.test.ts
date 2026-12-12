import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/seniority.vectors.json" with { type: "json" };
import {
  applySeniorityBandToPersonaDraft,
  clampTitlesAndYearsToSeniorityBand,
  isValidRoleBrainSeniorityBand,
  readTitleSeniorityLevel,
  readTitleSeniorityRange,
  type AutonomousSourcingPersonaDraft,
  type RoleBrainSeniorityBand,
} from "../src/index.js";

function bandOf(value: unknown): RoleBrainSeniorityBand | null {
  if (value === null) return null;
  if (!isValidRoleBrainSeniorityBand(value)) {
    throw new Error("A clamp vector carries an invalid band.");
  }
  return value;
}

const baseDraft: AutonomousSourcingPersonaDraft = Object.freeze({
  education: null,
  employment: "current",
  experienceYears: Object.freeze({ max: null, min: 0 }),
  locations: Object.freeze(["London"]),
  minTenureMonths: 12,
  rationale: "Engineers who run payment systems at scale.",
  titles: Object.freeze(["Software Engineer"]),
});

const midToSenior = Object.freeze({
  levelMax: "senior",
  levelMin: "mid",
  yearsMax: 10,
  yearsMin: 3,
} as const);

describe("autonomous sourcing title seniority level", () => {
  it("has the vectors this suite expects", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.titleLevels.length).toBeGreaterThanOrEqual(70);
    expect(vectors.titleRanges.length).toBeGreaterThanOrEqual(8);
    expect(vectors.clamps.length).toBeGreaterThanOrEqual(22);
  });

  it.each(vectors.titleLevels)(
    "reads $title as $expected",
    ({ title, expected }) => {
      expect(readTitleSeniorityLevel(title)).toBe(expected);
    },
  );

  it.each(vectors.titleRanges)(
    "reads $title as the range $expected",
    ({ title, expected }) => {
      expect(readTitleSeniorityRange(title)).toEqual(expected);
    },
  );

  it("reads a title's level as the lower end of its range", () => {
    expect(readTitleSeniorityLevel("Head of Engineering")).toBe("manager");
    expect(readTitleSeniorityRange("Head of Engineering")).toEqual({
      max: "executive",
      min: "manager",
    });
    expect(readTitleSeniorityRange("Software Engineer")).toBeNull();
  });

  it("reads Member of Technical Staff as no marker at all", () => {
    expect(readTitleSeniorityLevel("Member of Technical Staff")).toBeNull();
    expect(readTitleSeniorityLevel("member of technical staff")).toBeNull();
    expect(readTitleSeniorityLevel("Staff Engineer")).toBe("lead");
  });

  it("is stateless between calls", () => {
    for (let call = 0; call < 3; call += 1) {
      expect(readTitleSeniorityLevel("Senior Product Manager")).toBe("senior");
      expect(readTitleSeniorityLevel("Engineering Manager")).toBe("manager");
      expect(readTitleSeniorityLevel("Senior Product Marketing Manager")).toBe(
        "senior",
      );
    }
  });
});

describe("autonomous sourcing seniority band clamp", () => {
  it.each(vectors.clamps)("$name", (entry) => {
    const draft = Object.freeze({
      ...baseDraft,
      experienceYears: entry.draft.experienceYears,
      titles: entry.draft.titles,
    });
    const clamped = applySeniorityBandToPersonaDraft(draft, bandOf(entry.band));
    expect(clamped.titles).toEqual(entry.expected.titles);
    expect(clamped.experienceYears).toEqual(entry.expected.experienceYears);
    expect({
      ...clamped,
      experienceYears: null,
      titles: null,
    }).toEqual({ ...baseDraft, experienceYears: null, titles: null });
  });

  it("returns the very same draft for a null band", () => {
    expect(applySeniorityBandToPersonaDraft(baseDraft, null)).toBe(baseDraft);
  });

  it("drops the titles above and below a mid to senior band and keeps the unmarked", () => {
    const clamped = applySeniorityBandToPersonaDraft(
      {
        ...baseDraft,
        titles: [
          "Member of Technical Staff",
          "Staff Engineer",
          "Principal Engineer",
          "VP Engineering",
          "Junior Engineer",
        ],
      },
      midToSenior,
    );
    expect(clamped.titles).toEqual(["Member of Technical Staff"]);
  });

  it("does not change its input and freezes what it returns", () => {
    const draft = Object.freeze({
      ...baseDraft,
      titles: Object.freeze(["Staff Engineer", "Senior Engineer"]),
    });
    const clamped = applySeniorityBandToPersonaDraft(draft, midToSenior);
    expect(draft.titles).toEqual(["Staff Engineer", "Senior Engineer"]);
    expect(Object.isFrozen(clamped)).toBe(true);
    expect(Object.isFrozen(clamped.titles)).toBe(true);
    expect(Object.isFrozen(clamped.experienceYears)).toBe(true);
  });
});

describe("autonomous sourcing shared band clamp", () => {
  it.each(vectors.clamps.filter((entry) => entry.band !== null))(
    "clamps titles and years as the draft clamp does: $name",
    (entry) => {
      const band = bandOf(entry.band);
      if (band === null) throw new Error("Expected a band.");
      const clamped = clampTitlesAndYearsToSeniorityBand(
        {
          experienceYears: entry.draft.experienceYears,
          titles: entry.draft.titles,
        },
        band,
      );
      expect(clamped.titles).toEqual(entry.expected.titles);
      expect(clamped.experienceYears).toEqual(entry.expected.experienceYears);
      expect(Object.isFrozen(clamped)).toBe(true);
      expect(Object.isFrozen(clamped.titles)).toBe(true);
      expect(Object.isFrozen(clamped.experienceYears)).toBe(true);
    },
  );
});
