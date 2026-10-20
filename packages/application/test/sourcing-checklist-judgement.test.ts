import { describe, expect, it } from "vitest";

import type { SourcingChecklistEvidence } from "@provena/contracts";

import { resolveSourcingChecklistJudgement } from "../src/sourcing-checklist-judgement.ts";

const emptyEvidence = Object.freeze({
  definitionId: null,
  employer: null,
  growthMeasured: null,
  growthPctPerYear: null,
  months: null,
  promotions: null,
  truncated: null,
  years: null,
  estimatedAge: null,
  graduationYear: null,
  companyHeadcount: null,
  companyRoundOn: null,
  ageBasis: null,
  inferredGender: null,
  companyStage: null,
  stageMeasured: null,
});

const codeEvidence: SourcingChecklistEvidence = Object.freeze({
  closeness: 1,
  evaluatorVersion: 7,
  judgement: { state: "none" as const },
  requirements: [
    {
      closeness: 1,
      evidence: emptyEvidence,
      id: "title",
      judgement: null,
      status: "pass" as const,
    },
    {
      closeness: null,
      evidence: emptyEvidence,
      id: "payments",
      judgement: null,
      status: "pending_judgement" as const,
    },
  ],
  schemaVersion: 6 as const,
});

const signalScores = Object.freeze({
  criteria: [],
  facts: {
    tenure: { averageMonths: null, currentMonths: null, employers: 0 },
    trajectory: { label: "unknown" as const, promotions: 0, spanMonths: null },
  },
  judgementPending: 2,
  schemaVersion: 1 as const,
});

function assessments(requirementVerdict: "met" | "not" | "partly") {
  return [
    {
      explanation: "Requirement sentence.",
      requirementId: "payments",
      role: "requirement" as const,
      strategyCriterionId: "11111111-1111-4111-8111-111111111111",
      verdict: requirementVerdict,
      weight: "low" as const,
    },
    {
      explanation: "Preference sentence.",
      requirementId: null,
      role: "preference" as const,
      strategyCriterionId: "22222222-2222-4222-8222-222222222222",
      verdict: "met" as const,
      weight: "medium" as const,
    },
  ];
}

describe("resolveSourcingChecklistJudgement", () => {
  it("returns a zero-contribution criterion row for the judged requirement and a blended one for the preference", () => {
    const resolved = resolveSourcingChecklistJudgement({
      assessments: assessments("met"),
      codeEvidence,
      signalScores,
    });
    expect(resolved.band).toBe("match");
    expect(resolved.checklistEvidence.schemaVersion).toBe(6);
    expect(resolved.checklistEvidence.evaluatorVersion).toBe(
      codeEvidence.evaluatorVersion,
    );
    expect(resolved.requirementAssessments).toEqual([
      {
        explanation: "Requirement sentence.",
        outcome: "matched",
        scoreContribution: 0,
        strategyCriterionId: "11111111-1111-4111-8111-111111111111",
      },
    ]);
    expect(resolved.preferenceAssessments).toHaveLength(1);
    expect(resolved.preferenceAssessments[0]?.strategyCriterionId).toBe(
      "22222222-2222-4222-8222-222222222222",
    );
  });

  it("bands a partly verdict Near-miss and keeps its partial requirement row", () => {
    const resolved = resolveSourcingChecklistJudgement({
      assessments: assessments("partly"),
      codeEvidence,
      signalScores,
    });
    expect(resolved.band).toBe("near_miss");
    expect(resolved.requirementAssessments[0]?.outcome).toBe("partial");
  });

  it("writes no criterion rows for a Hidden verdict", () => {
    const resolved = resolveSourcingChecklistJudgement({
      assessments: assessments("not"),
      codeEvidence,
      signalScores,
    });
    expect(resolved.band).toBe("hidden");
    expect(resolved.requirementAssessments).toEqual([]);
    expect(resolved.preferenceAssessments).toEqual([]);
    expect(resolved.tier).toBeNull();
  });

  it("floors a Hidden verdict at Near miss for an import, keeping every verdict as judged", () => {
    const resolved = resolveSourcingChecklistJudgement({
      assessments: assessments("not"),
      codeEvidence,
      hiddenFloor: true,
      signalScores,
    });
    expect(resolved.band).toBe("near_miss");
    expect(resolved.tier).toBe(2);
    expect(
      resolved.checklistEvidence.requirements.map(
        (requirement) => requirement.status,
      ),
    ).toEqual(["pass", "fail"]);
    expect(resolved.requirementAssessments).toEqual([
      {
        explanation: "Requirement sentence.",
        outcome: "missed",
        scoreContribution: 0,
        strategyCriterionId: "11111111-1111-4111-8111-111111111111",
      },
    ]);
    expect(resolved.preferenceAssessments).toHaveLength(1);
  });

  it("leaves a band that was not Hidden alone when the floor is on", () => {
    const resolved = resolveSourcingChecklistJudgement({
      assessments: assessments("met"),
      codeEvidence,
      hiddenFloor: true,
      signalScores,
    });
    expect(resolved.band).toBe("match");
  });
});
