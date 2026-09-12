import { describe, expect, it } from "vitest";

import {
  classifyStrategyCriterionEvidence,
  isStrategyCriterionEvidenceKinds,
  normalizeStrategyCriterionEvidenceText,
  strategyCriterionEvidenceClassifierVersion,
  strategyCriterionEvidenceKeywordsV1,
  strategyCriterionEvidenceKinds,
} from "../src/index.js";

describe("criterion evidence classification", () => {
  it.each([
    {
      criterion: {
        label: "Metro location fit",
        description: "Lives in the New York City metro area.",
      },
      expected: { evidenceKinds: ["location"], resolvableOnSearch: true },
    },
    {
      criterion: {
        label: "Founder title",
        description: "Current title is founder or CTO.",
      },
      expected: { evidenceKinds: ["title"], resolvableOnSearch: true },
    },
    {
      criterion: {
        label: "Senior engineer title at a startup",
        description: "Holds a senior engineer title at a startup.",
      },
      expected: {
        evidenceKinds: ["company_size", "seniority", "title"],
        resolvableOnSearch: true,
      },
    },
    {
      criterion: {
        label: "Production ownership",
        description: "Owned production systems.",
      },
      expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
    },
    {
      criterion: {
        label: "Mentoring engineers",
        description: "Mentors other engineers.",
      },
      expected: {
        evidenceKinds: ["prose", "title"],
        resolvableOnSearch: false,
      },
    },
    {
      criterion: {
        label: "Culture add",
        description: "Would be a thoughtful teammate.",
      },
      expected: { evidenceKinds: ["prose"], resolvableOnSearch: false },
    },
  ])("classifies $criterion.label", ({ criterion, expected }) => {
    expect(classifyStrategyCriterionEvidence(criterion)).toEqual(expected);
  });

  it("matches whole normalized tokens only", () => {
    expect(
      normalizeStrategyCriterionEvidenceText(" End-To-End, CO-FOUNDER! "),
    ).toBe("end to end co founder");
    expect(
      classifyStrategyCriterionEvidence({
        label: "End-To-End",
        description: "Delivery.",
      }).evidenceKinds,
    ).toEqual(["prose"]);
    // "own" and "vp" must not match inside unrelated words.
    expect(
      classifyStrategyCriterionEvidence({
        label: "Known clowns",
        description: "Visits vpn towns.",
      }),
    ).toEqual({ evidenceKinds: ["prose"], resolvableOnSearch: false });
    // Non-ASCII letters are separators, never lowercased into keywords.
    expect(normalizeStrategyCriterionEvidenceText("İC Élan")).toBe("c lan");
  });

  it("keeps the versioned keyword table canonical for its SQL mirror", () => {
    expect(strategyCriterionEvidenceClassifierVersion).toBe(
      "strategy-criterion-evidence-v1",
    );
    expect([...strategyCriterionEvidenceKinds]).toEqual(
      [...strategyCriterionEvidenceKinds].sort(),
    );
    for (const kind of strategyCriterionEvidenceKinds) {
      const keywords = strategyCriterionEvidenceKeywordsV1[kind];
      expect(keywords.length).toBeGreaterThan(0);
      expect([...keywords]).toEqual([...new Set(keywords)].sort());
      for (const keyword of keywords)
        expect(normalizeStrategyCriterionEvidenceText(keyword)).toBe(keyword);
    }
  });

  it("accepts only a sorted, unique, non-empty set of known kinds", () => {
    expect(isStrategyCriterionEvidenceKinds(["location", "title"])).toBe(true);
    expect(isStrategyCriterionEvidenceKinds(["title", "location"])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds(["title", "title"])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds([])).toBe(false);
    expect(isStrategyCriterionEvidenceKinds(["skills"])).toBe(false);
  });
});
