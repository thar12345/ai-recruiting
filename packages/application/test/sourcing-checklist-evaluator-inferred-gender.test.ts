import { describe, expect, it, vi } from "vitest";

import {
  sourcingChecklistEvidenceV7Schema,
  sourcingSearchSpecSchema,
  type SourcingChecklistEvidence,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { evaluateSourcingChecklist } from "../src/sourcing-checklist-evaluator.ts";
import { resolveSourcingChecklistJudgement } from "../src/sourcing-checklist-judgement.ts";
import { readProfile } from "../src/sourcing-profile-facts.ts";

// The evaluator runs the real name rules against a three-name table.
vi.mock("@provena/domain/first-name-gender", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@provena/domain/first-name-gender")>();
  return {
    ...actual,
    inferGenderFromFirstName: actual.createFirstNameGenderInference({
      marker: "synthetic",
      female: "synthetic mary sarah",
      male: "synthetic james",
    }),
  };
});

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

function spec(requirements: readonly Record<string, unknown>[]) {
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
    requirements: requirements.map((rule, index) => ({
      id: `req-${String(index)}`,
      label: `Requirement ${String(index)}`,
      rule,
      allowance: { min: null, max: null },
      origin: "agent",
    })),
    definitions: [],
    notes: { assumptions: [], answers: [] },
  }) as SourcingChecklistSpec;
}

function knownEvidence(receivedCount: number) {
  return {
    invalidWithinLimitCount: 0,
    omittedByLimitCount: 0,
    receivedCount,
  };
}

function row(fullName?: unknown) {
  return {
    profileJson: {
      ...(fullName === undefined ? {} : { fullName }),
      collectionEvidence: {
        currentEmployment: knownEvidence(1),
        employmentTruncated: false,
        pastEmployment: knownEvidence(0),
        schools: knownEvidence(0),
      },
      currentEmployment: [
        {
          companyId: RAMP,
          employerName: "Ramp",
          endDate: null,
          startDate: { precision: "day", value: "2024-01-01" },
          title: "Engineer",
        },
      ],
      pastEmployment: [],
      schools: [],
    },
    providerRank: 1,
  };
}

const passingEmployer = {
  kind: "employer",
  quantifier: "any",
  companyIds: [RAMP],
  values: ["Ramp"],
};

const female = { kind: "inferred_gender", value: "female" };
const male = { kind: "inferred_gender", value: "male" };

function only(
  rules: readonly Record<string, unknown>[],
  fullName?: unknown,
  requirementIndex = 0,
) {
  const [result] = evaluateSourcingChecklist(spec(rules), [row(fullName)], {
    asOfDateUtc,
  });
  return {
    result: result!,
    entry: result!.checklistEvidence.requirements[requirementIndex]!,
  };
}

describe("inferred gender requirement (PRO-310)", () => {
  it("passes a name that decides the requirement's value", () => {
    const { result, entry } = only([passingEmployer, female], "Mary Smith", 1);
    expect(entry.status).toBe("pass");
    expect(entry.closeness).toBe(1);
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      inferredGender: "female",
    });
    expect(result.band).toBe("match");
    expect(
      sourcingChecklistEvidenceV7Schema.safeParse(result.checklistEvidence)
        .success,
    ).toBe(true);
  });

  it("fails a name that decides the other value and hides the row", () => {
    const { result, entry } = only([passingEmployer, male], "Mary Smith", 1);
    expect(entry.status).toBe("fail");
    expect(entry.closeness).toBe(0);
    expect(entry.evidence).toEqual({
      ...allNullDetail,
      inferredGender: "female",
    });
    expect(result.band).toBe("hidden");
  });

  it.each([
    ["a name outside the table", "Jordan Lee"],
    ["no name", undefined],
    ["an empty name", ""],
    ["a non-string name", 42],
    ["a family name after a title", "Dr. Smith"],
  ])("leaves %s unverified and bands Near-miss", (_label, fullName) => {
    const { result, entry } = only([passingEmployer, female], fullName, 1);
    expect(entry.status).toBe("unverified");
    expect(entry.closeness).toBeNull();
    expect(entry.evidence).toEqual(allNullDetail);
    expect(result.band).toBe("near_miss");
    expect(result.matchRank).not.toBeNull();
  });

  it("leaves a redacted snapshot unverified", () => {
    const [result] = evaluateSourcingChecklist(
      spec([passingEmployer, female]),
      [{ profileJson: { redacted: true }, providerRank: 1 }],
      { asOfDateUtc },
    );
    expect(result!.checklistEvidence.requirements[1]!.status).toBe(
      "unverified",
    );
    expect(result!.checklistEvidence.requirements[1]!.evidence).toEqual(
      allNullDetail,
    );
  });

  it("bands Hidden when two requirements are unverified", () => {
    const { result } = only(
      [female, { kind: "estimated_age", min: 25, max: 35 }],
      "Jordan Lee",
    );
    expect(result.band).toBe("hidden");
  });

  it("inverts a decided name under not and keeps an undecided one unverified", () => {
    const notFemale = { kind: "group", op: "not", rules: [female] };
    expect(only([notFemale], "James Lee").entry.status).toBe("pass");
    expect(only([notFemale], "Mary Lee").entry.status).toBe("fail");
    expect(only([notFemale], "Jordan Lee").entry.status).toBe("unverified");
  });

  it("lets a passing sibling win an or group", () => {
    const rule = { kind: "group", op: "or", rules: [passingEmployer, male] };
    expect(only([rule], "Mary Lee").entry.status).toBe("pass");
  });

  it("keeps an and group unverified when the name does not decide", () => {
    const rule = { kind: "group", op: "and", rules: [passingEmployer, female] };
    expect(only([rule], "Jordan Lee").entry.status).toBe("unverified");
  });

  it("skips a leading title", () => {
    expect(only([female], "Dr. Sarah Chen").entry.status).toBe("pass");
  });
});

describe("readProfile fullName (PRO-310)", () => {
  it("returns the trimmed display name", () => {
    expect(readProfile({ fullName: "  Mary Smith  " }).fullName).toBe(
      "Mary Smith",
    );
  });

  it.each([
    ["a number", { fullName: 7 }],
    ["an empty string", { fullName: "" }],
    ["a blank string", { fullName: "   " }],
    ["a 301-character string", { fullName: "x".repeat(301) }],
    ["a missing key", {}],
    ["a non-record", "Mary Smith"],
    ["null", null],
  ])("returns null for %s", (_label, profileJson) => {
    expect(readProfile(profileJson).fullName).toBeNull();
  });

  it("accepts exactly 300 characters", () => {
    expect(readProfile({ fullName: "x".repeat(300) }).fullName).toHaveLength(
      300,
    );
  });
});

describe("judgement resolution keeps the inferred value (PRO-310)", () => {
  it("carries inferredGender through a requirement the judge does not assess", () => {
    const evidence: SourcingChecklistEvidence = {
      closeness: 1,
      evaluatorVersion: 1,
      judgement: { state: "none" },
      requirements: [
        {
          closeness: 1,
          evidence: { ...allNullDetail, inferredGender: "female" },
          id: "gender",
          judgement: null,
          status: "pass",
        },
        {
          closeness: null,
          evidence: allNullDetail,
          id: "payments",
          judgement: null,
          status: "pending_judgement",
        },
      ],
      schemaVersion: 6,
    };
    const resolved = resolveSourcingChecklistJudgement({
      assessments: [
        {
          explanation: "Requirement sentence.",
          requirementId: "payments",
          role: "requirement",
          strategyCriterionId: "11111111-1111-4111-8111-111111111111",
          verdict: "met",
          weight: "low",
        },
      ],
      codeEvidence: evidence,
      signalScores: {
        criteria: [],
        facts: {
          tenure: { averageMonths: null, currentMonths: null, employers: 0 },
          trajectory: { label: "unknown", promotions: 0, spanMonths: null },
        },
        judgementPending: 1,
        schemaVersion: 1,
      },
    });
    expect(
      resolved.checklistEvidence.requirements[0]!.evidence.inferredGender,
    ).toBe("female");
    expect(resolved.band).toBe("match");
  });
});
