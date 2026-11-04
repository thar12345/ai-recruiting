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

  describe("a requirement the profile could not decide", () => {
    type CodeStatus = "pass" | "near" | "fail";
    function evidenceWith(
      code: readonly CodeStatus[],
      judgedCount: number,
    ): SourcingChecklistEvidence {
      return {
        closeness: 1,
        evaluatorVersion: 7,
        judgement: { state: "none" as const },
        requirements: [
          ...code.map((status, index) => ({
            closeness: status === "pass" ? 1 : status === "near" ? 0.6 : 0,
            evidence: emptyEvidence,
            id: `code-${index}`,
            judgement: null,
            status,
          })),
          ...Array.from({ length: judgedCount }, (_, index) => ({
            closeness: null,
            evidence: emptyEvidence,
            id: `judged-${index}`,
            judgement: null,
            status: "pending_judgement" as const,
          })),
        ],
        schemaVersion: 6 as const,
      };
    }

    type Verdict = "met" | "not" | "not_enough_evidence" | "partly";
    function verdicts(list: readonly Verdict[]) {
      return list.map((verdict, index) => ({
        explanation: "Requirement sentence.",
        requirementId: `judged-${index}`,
        role: "requirement" as const,
        strategyCriterionId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        verdict,
        weight: "low" as const,
      }));
    }

    function resolve(
      code: readonly CodeStatus[],
      list: readonly Verdict[],
      extra?: { hiddenFloor?: boolean },
    ) {
      return resolveSourcingChecklistJudgement({
        assessments: verdicts(list),
        codeEvidence: evidenceWith(code, list.length),
        signalScores,
        ...extra,
      });
    }

    it("makes a person who passed every code check a near miss, not hidden, when two are unconfirmed", () => {
      const resolved = resolve(
        ["pass", "pass"],
        ["not_enough_evidence", "not_enough_evidence"],
      );
      expect(resolved.band).toBe("near_miss");
      expect(resolved.tier).toBe(2);
      expect(resolved.checklistEvidence.closeness).toBe(0.5);
      expect(
        resolved.checklistEvidence.requirements.map((item) => item.status),
      ).toEqual(["pass", "pass", "unverified", "unverified"]);
      expect(
        resolved.requirementAssessments.map((item) => item.outcome),
      ).toEqual(["unknown", "unknown"]);
    });

    it("makes a person a near miss with three unconfirmed", () => {
      const resolved = resolve(
        ["pass"],
        ["not_enough_evidence", "not_enough_evidence", "not_enough_evidence"],
      );
      expect(resolved.band).toBe("near_miss");
    });

    it("never lets one unconfirmed requirement contribute to a match", () => {
      const resolved = resolve(["pass"], ["met", "not_enough_evidence"]);
      expect(resolved.band).toBe("near_miss");
      expect(resolved.tier).toBe(2);
    });

    it("still hides a person with a judged not beside unconfirmed ones", () => {
      const resolved = resolve(
        ["pass"],
        ["not", "not_enough_evidence", "not_enough_evidence"],
      );
      expect(resolved.band).toBe("hidden");
      expect(resolved.requirementAssessments).toEqual([]);
      expect(resolved.matchScore).toBeNull();
    });

    it("still hides a person whose code checks fail twice, whatever is unconfirmed", () => {
      expect(resolve(["fail", "fail"], ["not_enough_evidence"]).band).toBe(
        "hidden",
      );
      expect(resolve(["pass", "fail", "near"], ["met"]).band).toBe("hidden");
    });

    it("keeps one failed code check beside an unconfirmed requirement hidden", () => {
      expect(resolve(["fail"], ["not_enough_evidence"]).band).toBe("hidden");
    });

    it("keeps a code near as the near miss and its closeness beside unconfirmed ones", () => {
      const resolved = resolve(
        ["near"],
        ["not_enough_evidence", "not_enough_evidence"],
      );
      expect(resolved.band).toBe("near_miss");
      expect(resolved.checklistEvidence.closeness).toBe(0.6);
    });

    it("hides a person with a code near and a judged partly together", () => {
      expect(resolve(["near"], ["partly", "not_enough_evidence"]).band).toBe(
        "hidden",
      );
    });

    it("matches when every requirement is met", () => {
      const resolved = resolve(["pass"], ["met", "met"]);
      expect(resolved.band).toBe("match");
      expect(resolved.checklistEvidence.closeness).toBe(1);
    });

    it("floors only a hidden verdict for an import, never an unconfirmed near miss", () => {
      expect(
        resolve(["pass"], ["not_enough_evidence", "not_enough_evidence"], {
          hiddenFloor: true,
        }).band,
      ).toBe("near_miss");
      expect(
        resolve(["fail", "fail"], ["met"], { hiddenFloor: true }).band,
      ).toBe("near_miss");
    });

    it("leaves a preference verdict out of the band and still blends it", () => {
      const resolved = resolveSourcingChecklistJudgement({
        assessments: [
          ...verdicts(["met"]),
          {
            explanation: "Preference sentence.",
            requirementId: null,
            role: "preference" as const,
            strategyCriterionId: "22222222-2222-4222-8222-222222222222",
            verdict: "not_enough_evidence" as const,
            weight: "medium" as const,
          },
        ],
        codeEvidence: evidenceWith(["pass"], 1),
        signalScores,
      });
      expect(resolved.band).toBe("match");
      expect(resolved.preferenceAssessments).toHaveLength(1);
    });
  });
});
