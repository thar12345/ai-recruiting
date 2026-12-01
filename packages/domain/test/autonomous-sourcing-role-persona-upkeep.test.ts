import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/role-persona-upkeep.vectors.json" with { type: "json" };
import {
  autonomousSourcingPersonaRewriteReasonCodes,
  autonomousSourcingPersonaRunFeedbackOutcomes,
  autonomousSourcingReviewReasonCodes,
  autonomousSourcingRolePersonaStatKeys,
  autonomousSourcingRolePersonaStatsOutcomes,
  autonomousSourcingRolePersonaUpkeepActions,
  autonomousSourcingRolePersonaUpkeepDecisions,
  autonomousSourcingRolePersonaUpkeepOutcomes,
  autonomousSourcingRolePersonaUpkeepReasons,
  autonomousSourcingRolePersonaUpkeepRunOutcomes,
  autonomousSourcingRolePersonaUpkeepRunTriggers,
  autonomousSourcingRolePersonaUpkeepTriggerByReason,
  decideAutonomousSourcingRolePersonaRetirements,
  decideAutonomousSourcingRolePersonaUpkeep,
  isAutonomousSourcingRolePersonaClusterNew,
  isAutonomousSourcingRolePersonaLowApproval,
  isAutonomousSourcingRolePersonaRoundExhausted,
  primaryAutonomousSourcingRolePersonaUpkeepTrigger,
  type AutonomousSourcingRolePersonaRoundInput,
  type AutonomousSourcingRolePersonaUpkeepInput,
  type AutonomousSourcingRolePersonaUpkeepReason,
} from "../src/index.js";

describe("autonomous sourcing role persona upkeep catalogue", () => {
  it("pins every closed list", () => {
    expect([...autonomousSourcingRolePersonaUpkeepReasons]).toEqual([
      "first",
      "brief_changed",
      "retire_floor",
      "all_exhausted",
      "feedback",
      "lessons",
      "uncovered_companies",
    ]);
    expect([...autonomousSourcingRolePersonaUpkeepRunTriggers]).toEqual([
      "first",
      "brief_changed",
      "feedback",
      "lessons",
    ]);
    expect([...autonomousSourcingRolePersonaUpkeepActions]).toEqual([
      "kept",
      "retired",
      "flagged",
      "floor_kept",
      "exhausted",
    ]);
    expect([...autonomousSourcingRolePersonaUpkeepDecisions]).toEqual([
      "reuse",
      "write",
    ]);
    expect([...autonomousSourcingRolePersonaUpkeepRunOutcomes]).toEqual([
      "queued",
      "replayed",
      "run_open",
    ]);
    expect([...autonomousSourcingRolePersonaUpkeepOutcomes]).toEqual([
      "applied",
      "replayed",
      "invalid_request",
      "not_found",
      "not_role_personas",
      "role_inactive",
      "cycle_ended",
      "already_planned",
    ]);
    expect([...autonomousSourcingPersonaRunFeedbackOutcomes]).toEqual([
      "loaded",
      "none",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingRolePersonaStatsOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "role_not_found",
      "not_role_personas",
    ]);
    expect([...autonomousSourcingRolePersonaStatKeys]).toEqual([
      "found",
      "codePassed",
      "strong",
      "maybe",
      "no",
      "approved",
      "rejected",
      "sampleApproved",
      "sampleRejected",
    ]);
  });

  it("maps every reason to a trigger a persona run accepts", () => {
    expect(
      Object.keys(autonomousSourcingRolePersonaUpkeepTriggerByReason).sort(),
    ).toEqual([...autonomousSourcingRolePersonaUpkeepReasons].sort());
    for (const trigger of Object.values(
      autonomousSourcingRolePersonaUpkeepTriggerByReason,
    )) {
      expect(autonomousSourcingRolePersonaUpkeepRunTriggers).toContain(trigger);
    }
    expect(autonomousSourcingRolePersonaUpkeepTriggerByReason).toEqual({
      all_exhausted: "feedback",
      brief_changed: "brief_changed",
      feedback: "feedback",
      first: "first",
      lessons: "lessons",
      retire_floor: "feedback",
      uncovered_companies: "feedback",
    });
  });

  it("reports reject reasons over the codes a persona rewrite acts on", () => {
    for (const code of autonomousSourcingPersonaRewriteReasonCodes) {
      expect(autonomousSourcingReviewReasonCodes).toContain(code);
    }
  });
});

describe("isAutonomousSourcingRolePersonaLowApproval", () => {
  for (const vector of vectors.lowApproval) {
    it(vector.name, () => {
      expect(
        isAutonomousSourcingRolePersonaLowApproval(
          { approved: vector.approved, rejected: vector.rejected },
          { maxApprovalPercent: vector.percent, minDecisions: vector.min },
        ),
      ).toBe(vector.expected);
    });
  }
});

describe("decideAutonomousSourcingRolePersonaRetirements", () => {
  for (const vector of vectors.retirements) {
    it(vector.name, () => {
      const result = decideAutonomousSourcingRolePersonaRetirements(
        vector.personas.map((persona) => ({
          approved: persona.a,
          createdAt: persona.t,
          held: persona.held,
          personaId: persona.id,
          rejected: persona.r,
        })),
        { maxApprovalPercent: vector.percent, minDecisions: vector.min },
      );
      expect(Object.fromEntries(result.actions)).toEqual(
        vector.expected.actions,
      );
      expect(result.retireFloor).toBe(vector.expected.retireFloor);
    });
  }

  it("never leaves a Role with no active persona", () => {
    for (const vector of vectors.retirements) {
      if (vector.personas.length === 0) continue;
      const result = decideAutonomousSourcingRolePersonaRetirements(
        vector.personas.map((persona) => ({
          approved: persona.a,
          createdAt: persona.t,
          held: persona.held,
          personaId: persona.id,
          rejected: persona.r,
        })),
        { maxApprovalPercent: vector.percent, minDecisions: vector.min },
      );
      expect(
        [...result.actions.values()].filter((action) => action !== "retired"),
      ).not.toHaveLength(0);
    }
  });

  it("never retires a held persona", () => {
    for (const vector of vectors.retirements) {
      const result = decideAutonomousSourcingRolePersonaRetirements(
        vector.personas.map((persona) => ({
          approved: persona.a,
          createdAt: persona.t,
          held: persona.held,
          personaId: persona.id,
          rejected: persona.r,
        })),
        { maxApprovalPercent: vector.percent, minDecisions: vector.min },
      );
      for (const persona of vector.personas) {
        if (persona.held) {
          expect(result.actions.get(persona.id)).not.toBe("retired");
        }
      }
    }
  });
});

describe("isAutonomousSourcingRolePersonaRoundExhausted", () => {
  for (const vector of vectors.exhausted) {
    it(vector.name, () => {
      const round: AutonomousSourcingRolePersonaRoundInput = {
        newPeople: vector.newPeople,
        persisted: vector.persisted,
        planStatus:
          vector.planStatus as AutonomousSourcingRolePersonaRoundInput["planStatus"],
        sent: vector.sent,
        unsettled: vector.unsettled,
      };
      expect(isAutonomousSourcingRolePersonaRoundExhausted(round)).toBe(
        vector.expected,
      );
    });
  }
});

describe("isAutonomousSourcingRolePersonaClusterNew", () => {
  for (const vector of vectors.clusterNew) {
    it(vector.name, () => {
      expect(
        isAutonomousSourcingRolePersonaClusterNew({
          answeredTotalRejects: vector.answeredTotalRejects,
          clusters: vector.clusters,
          minRejects: vector.minRejects,
          totalRejects: vector.totalRejects,
        }),
      ).toBe(vector.expected);
    });
  }
});

describe("decideAutonomousSourcingRolePersonaUpkeep", () => {
  for (const vector of vectors.reasons) {
    it(vector.name, () => {
      const plan = decideAutonomousSourcingRolePersonaUpkeep(
        vector.input as AutonomousSourcingRolePersonaUpkeepInput,
      );
      expect(plan.decision).toBe(vector.expected.decision);
      expect([...plan.reasons]).toEqual(vector.expected.reasons);
      expect(plan.primaryTrigger).toBe(vector.expected.trigger);
      expect(
        primaryAutonomousSourcingRolePersonaUpkeepTrigger(plan.reasons),
      ).toBe(vector.expected.trigger);
    });
  }

  it("uses every reason, action and decision in at least one vector", () => {
    const reasons = new Set<string>(
      vectors.reasons.flatMap((vector) => vector.expected.reasons),
    );
    for (const reason of autonomousSourcingRolePersonaUpkeepReasons) {
      expect(reasons.has(reason)).toBe(true);
    }
    const actions = new Set<string>(
      vectors.retirements.flatMap((vector) =>
        Object.values(vector.expected.actions),
      ),
    );
    for (const action of ["kept", "retired", "flagged", "floor_kept"]) {
      expect(actions.has(action)).toBe(true);
    }
    expect(vectors.exhausted.some((vector) => vector.expected)).toBe(true);
    const decisions = new Set<string>(
      vectors.reasons.map((vector) => vector.expected.decision),
    );
    for (const decision of autonomousSourcingRolePersonaUpkeepDecisions) {
      expect(decisions.has(decision)).toBe(true);
    }
  });

  it("returns no trigger without a reason", () => {
    expect(primaryAutonomousSourcingRolePersonaUpkeepTrigger([])).toBeNull();
    const reasons: readonly AutonomousSourcingRolePersonaUpkeepReason[] = [
      "uncovered_companies",
      "lessons",
    ];
    expect(primaryAutonomousSourcingRolePersonaUpkeepTrigger(reasons)).toBe(
      "lessons",
    );
  });
});
