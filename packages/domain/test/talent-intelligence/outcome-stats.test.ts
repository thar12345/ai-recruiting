import { describe, expect, it } from "vitest";

import vectors from "../../src/talent-intelligence/outcome-stats.vectors.json" with { type: "json" };
import {
  decideTalentRoleBrief,
  decideTalentRoleKind,
  outcomeEventOutcomesByStage,
  outcomeEventStages,
  outcomeFunnelGroupings,
  outcomeFunnelStepRules,
  outcomeFunnelSteps,
  outcomeFunnelThisClientOnlyGroupings,
  outcomeReasonCodeGroup,
  outcomeRoleBrainItemCodePattern,
  outcomeStepRateBasisPoints,
  roleBrainSeniorityLevels,
  talentRoleSeniorityBandsOverlap,
  type RoleBrainSeniorityBand,
  type RoleBrainSeniorityLevel,
  type TalentFunctionKey,
  type TalentRoleBriefInputs,
} from "../../src/index.js";

describe("outcome stats vectors", () => {
  it("rates every vector the way the database does", () => {
    for (const vector of vectors.rates) {
      if (vector.continued > vector.previousReached) continue;
      expect(
        outcomeStepRateBasisPoints(
          vector.continued,
          vector.previousReached,
          vector.minimumSample,
        ),
      ).toBe(vector.expected);
    }
  });

  it("overlaps every pair of seniority ranges the way the database does", () => {
    for (const vector of vectors.overlaps) {
      expect(
        talentRoleSeniorityBandsOverlap(
          vector.a as {
            min: RoleBrainSeniorityLevel;
            max: RoleBrainSeniorityLevel;
          },
          vector.b as {
            min: RoleBrainSeniorityLevel;
            max: RoleBrainSeniorityLevel;
          },
        ),
      ).toBe(vector.expected);
    }
  });

  it("groups every reason code the way the database does", () => {
    for (const vector of vectors.reasonCodes) {
      expect(outcomeReasonCodeGroup(vector.code)).toBe(vector.expected);
    }
  });
});

describe("outcomeStepRateBasisPoints", () => {
  it("withholds a rate below the minimum sample and with nobody at the step before", () => {
    expect(outcomeStepRateBasisPoints(0, 0, 0)).toBeNull();
    expect(outcomeStepRateBasisPoints(5, 9, 10)).toBeNull();
    expect(outcomeStepRateBasisPoints(5, 10, 10)).toBe(5000);
  });

  it("rounds down", () => {
    expect(outcomeStepRateBasisPoints(1, 3, 1)).toBe(3333);
    expect(outcomeStepRateBasisPoints(2, 3, 1)).toBe(6666);
  });

  it("refuses a count that is negative, fractional or larger than the step before", () => {
    expect(() => outcomeStepRateBasisPoints(-1, 10, 10)).toThrow(RangeError);
    expect(() => outcomeStepRateBasisPoints(1.5, 10, 10)).toThrow(RangeError);
    expect(() => outcomeStepRateBasisPoints(1, 10, Number.NaN)).toThrow(
      RangeError,
    );
    expect(() => outcomeStepRateBasisPoints(11, 10, 10)).toThrow(RangeError);
  });
});

describe("the funnel definition", () => {
  it("names a previous step that comes earlier for every step but the first", () => {
    outcomeFunnelSteps.forEach((step, index) => {
      const { previous } = outcomeFunnelStepRules[step];
      if (index === 0) {
        expect(previous).toBeNull();
      } else {
        expect(previous).not.toBeNull();
        expect(outcomeFunnelSteps.indexOf(previous!)).toBeLessThan(index);
      }
    });
  });

  it("only uses stages and outcomes an event can have", () => {
    for (const step of outcomeFunnelSteps) {
      for (const alternative of outcomeFunnelStepRules[step].alternatives) {
        for (const stage of alternative.stages) {
          expect(outcomeEventStages as readonly string[]).toContain(stage);
          for (const outcome of alternative.outcomes ?? []) {
            expect(
              outcomeEventOutcomesByStage[
                stage as (typeof outcomeEventStages)[number]
              ],
            ).toContain(outcome);
          }
        }
      }
    }
  });

  it("keeps the this-client-only groupings among the groupings", () => {
    for (const grouping of outcomeFunnelThisClientOnlyGroupings) {
      expect(outcomeFunnelGroupings).toContain(grouping);
    }
  });

  it("lists the seniority ladder the overlap reads", () => {
    expect(roleBrainSeniorityLevels).toHaveLength(7);
  });
});

describe("outcomeRoleBrainItemCodePattern", () => {
  it("accepts a brain item code and a uuid and rejects a fixed code", () => {
    expect(outcomeRoleBrainItemCodePattern.test("brain:x")).toBe(true);
    expect(
      outcomeRoleBrainItemCodePattern.test(
        "3f1e2d4c-0000-4000-8000-000000000001",
      ),
    ).toBe(true);
    expect(outcomeRoleBrainItemCodePattern.test("too_senior")).toBe(false);
  });
});

const band: RoleBrainSeniorityBand = {
  levelMax: "lead",
  levelMin: "senior",
  yearsMax: 12,
  yearsMin: 5,
};

function briefInputs(
  overrides: Partial<TalentRoleBriefInputs>,
): TalentRoleBriefInputs {
  return {
    approved: {
      locationRules: [],
      mustHaves: [],
      seniorityBand: band,
      source: {
        approvedAt: new Date("2026-11-01T10:00:00.000Z"),
        kind: "role_brain",
        versionId: "11111111-1111-4111-8111-111111111111",
        versionNumber: 1,
      },
      targetCompanies: [],
    },
    clientStage: null,
    companyDomain: null,
    companyId: "22222222-2222-4222-8222-222222222222",
    companyName: "Client Co",
    functionCorrection: null,
    roleId: "33333333-3333-4333-8333-333333333333",
    roleTitle: "Senior Software Engineer",
    ...overrides,
  };
}

describe("decideTalentRoleKind", () => {
  const cases: readonly Partial<TalentRoleBriefInputs>[] = [
    {},
    { roleTitle: "Account Executive" },
    { functionCorrection: "design" as TalentFunctionKey },
    { functionCorrection: "other" as TalentFunctionKey, roleTitle: "Founder" },
    { roleTitle: "Head of Quasar Wrangling" },
    {
      approved: {
        locationRules: [],
        mustHaves: [],
        seniorityBand: null,
        source: {
          approvedAt: new Date("2026-11-01T10:00:00.000Z"),
          kind: "role_brain",
          versionId: "11111111-1111-4111-8111-111111111111",
          versionNumber: 1,
        },
        targetCompanies: [],
      },
    },
    { approved: null },
  ];

  it("equals the role brief's function and band wherever the brief has both", () => {
    for (const override of cases) {
      const inputs = briefInputs(override);
      const decision = decideTalentRoleBrief(inputs);
      const kind = decideTalentRoleKind({
        functionCorrection: inputs.functionCorrection,
        roleTitle: inputs.roleTitle,
        seniorityBand: inputs.approved?.seniorityBand ?? null,
      });
      if (decision.outcome === "ready") {
        expect(kind).toEqual({
          functionKey: decision.content.function.key,
          seniorityMax: decision.content.seniority.max,
          seniorityMin: decision.content.seniority.min,
        });
      } else {
        expect(kind).toBeNull();
        expect(
          decision.missing.some(
            (part) => part === "seniority_band" || part === "function",
          ) || inputs.approved === null,
        ).toBe(true);
      }
    }
  });

  it("is null exactly when the brief misses the band or the function", () => {
    for (const override of cases) {
      const inputs = briefInputs(override);
      const decision = decideTalentRoleBrief(inputs);
      const kind = decideTalentRoleKind({
        functionCorrection: inputs.functionCorrection,
        roleTitle: inputs.roleTitle,
        seniorityBand: inputs.approved?.seniorityBand ?? null,
      });
      const missesBandOrFunction =
        decision.outcome === "not_ready" &&
        decision.missing.some(
          (part) => part === "seniority_band" || part === "function",
        );
      const noApprovalButBand = inputs.approved === null;
      expect(kind === null).toBe(missesBandOrFunction || noApprovalButBand);
    }
  });

  it("lets a correction beat the title rule", () => {
    expect(
      decideTalentRoleKind({
        functionCorrection: "legal",
        roleTitle: "Senior Software Engineer",
        seniorityBand: band,
      })?.functionKey,
    ).toBe("legal");
  });
});
