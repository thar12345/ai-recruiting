import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/cycle-triggers.vectors.json" with { type: "json" };
import {
  autonomousSourcingAdvanceDefaults,
  autonomousSourcingAdvanceOutcomes,
  autonomousSourcingAdvanceRanges,
  autonomousSourcingAdvanceWaitStates,
  autonomousSourcingCycleTriggers,
  autonomousSourcingOverridablePauseReasons,
  autonomousSourcingPauseReasons,
  autonomousSourcingPolicyDefaults,
  autonomousSourcingRunNowRefusal,
  autonomousSourcingRunNowRefusals,
  decideAutonomousSourcingAdvance,
  firstAutonomousSourcingPauseReason,
  isAutonomousSourcingCycleDecidedEnough,
  isAutonomousSourcingCycleLowApproval,
  isAutonomousSourcingLowApprovalPause,
  type AutonomousSourcingAdvanceFacts,
} from "../src/index.js";

const rule = {
  cycleDecidedPercent: 80,
  decisionBatchMin: 10,
  pauseLowApprovalCycleCount: 2,
  pauseLowApprovalMaxPercent: 5,
  pauseLowApprovalMinDecisions: 10,
  pauseQueueUndecidedMax: 150,
} as const;

const idle: AutonomousSourcingAdvanceFacts = {
  buildActive: false,
  clientStageKnown: true,
  companyBrainCurrent: true,
  cycleOpen: false,
  enabled: true,
  endedCycles: [],
  latestCycle: null,
  latestEndedCycleNumber: 0,
  learningRunActive: false,
  monthlyCapReached: false,
  override: null,
  roleActive: true,
  roleBrain: { currentVersionId: "v1", latestApprovedVersionId: "v1" },
  searchActive: false,
  seniorityBandPresent: true,
  storedPause: null,
  targetsExhausted: false,
  undecidedTotal: 0,
};

function facts(
  change: Partial<AutonomousSourcingAdvanceFacts>,
): AutonomousSourcingAdvanceFacts {
  return { ...idle, ...change };
}

const decidedCycle = { decided: 80, sampleSettled: true, waiting: 20 };
const afterFirstCycle = facts({
  endedCycles: [{ approved: 5, cycleNumber: 1, decided: 10, queuedCount: 20 }],
  latestCycle: decidedCycle,
  latestEndedCycleNumber: 1,
});

describe("autonomous sourcing advance catalogue", () => {
  it("orders the eight pauses by precedence", () => {
    expect([...autonomousSourcingPauseReasons]).toEqual([
      "role_inactive",
      "role_brain_not_approved",
      "member_paused",
      "monthly_cap_reached",
      "weekly_target_met",
      "targets_exhausted",
      "queue_full",
      "low_approval",
    ]);
  });

  it("never lets the per-company decision produce a reason of the persona mode or the automatic start trigger", () => {
    const worst = facts({
      endedCycles: [
        { approved: 0, cycleNumber: 2, decided: 10, queuedCount: 20 },
        { approved: 0, cycleNumber: 1, decided: 10, queuedCount: 20 },
      ],
      latestEndedCycleNumber: 2,
      monthlyCapReached: true,
      targetsExhausted: true,
      undecidedTotal: 151,
    });
    const reasons = new Set<string>();
    for (const roleActive of [true, false]) {
      for (const monthlyCapReached of [true, false]) {
        for (const targetsExhausted of [true, false]) {
          const reason = firstAutonomousSourcingPauseReason(
            { ...worst, roleActive, monthlyCapReached, targetsExhausted },
            rule,
          );
          if (reason !== null) reasons.add(reason);
        }
      }
    }
    expect(reasons.has("member_paused")).toBe(false);
    expect(reasons.has("weekly_target_met")).toBe(false);
    for (const decision of [
      decideAutonomousSourcingAdvance(idle, rule),
      decideAutonomousSourcingAdvance(afterFirstCycle, rule),
    ]) {
      expect(decision).not.toMatchObject({ trigger: "auto_start" });
    }
  });

  it("lets a Member resume only the queue and the approval pauses", () => {
    expect([...autonomousSourcingOverridablePauseReasons]).toEqual([
      "queue_full",
      "low_approval",
    ]);
  });

  it("names what a Role waits for and what a visit did", () => {
    expect([...autonomousSourcingAdvanceWaitStates]).toEqual([
      "waiting_for_cycle",
      "waiting_for_target_list_build",
      "waiting_for_sourcing_run",
      "waiting_for_decisions",
      "waiting_for_learning",
      "company_brain_missing",
      "client_stage_unknown",
      "seniority_band_missing",
    ]);
    expect([...autonomousSourcingAdvanceOutcomes]).toEqual([
      "started",
      "paused",
      "waiting",
      "not_enabled",
      "busy",
      "not_found",
    ]);
    expect([...autonomousSourcingRunNowRefusals]).toEqual([
      "too_few_decisions",
      "waiting_for_learning",
    ]);
    expect([...autonomousSourcingCycleTriggers]).toEqual([
      "switch_on",
      "threshold",
      "manual",
      "auto_start",
    ]);
  });

  it("starts at 80 percent decided, 10 decisions, 150 waiting and 5 percent approved, and counts two low cycles from the catalogue", () => {
    const { pauseLowApprovalCycleCount, ...thresholds } = rule;
    expect(autonomousSourcingAdvanceDefaults).toEqual(thresholds);
    expect(autonomousSourcingAdvanceDefaults).not.toHaveProperty(
      "pauseLowApprovalCycleCount",
    );
    expect(pauseLowApprovalCycleCount).toBe(
      autonomousSourcingPolicyDefaults.low_approval_cycle_count,
    );
  });

  it("allows the policy ranges its CHECK allows", () => {
    expect(autonomousSourcingAdvanceRanges).toEqual({
      pauseLowApprovalMaxPercent: [0, 100],
      pauseLowApprovalMinDecisions: [1, 1000],
      pauseQueueUndecidedMax: [1, 10000],
    });
  });
});

describe("shared SQL and TypeScript cycle trigger vectors", () => {
  it.each(vectors.decidedEnough)(
    "reads decided share $name",
    ({ decided, expected, percent, waiting }) => {
      expect(
        isAutonomousSourcingCycleDecidedEnough({ decided, waiting }, percent),
      ).toBe(expected);
    },
  );

  it.each(vectors.lowApproval)(
    "reads low approval $name",
    ({
      approved,
      decided,
      expected,
      maxApprovalPercent,
      minDecisions,
      queuedCount,
    }) => {
      expect(
        isAutonomousSourcingCycleLowApproval(
          { approved, decided, queuedCount },
          {
            pauseLowApprovalMaxPercent: maxApprovalPercent,
            pauseLowApprovalMinDecisions: minDecisions,
          },
        ),
      ).toBe(expected);
    },
  );

  it.each(vectors.lowApprovalPause)(
    "reads the pause $name",
    ({ cycleCount, cycles, expected, maxApprovalPercent, minDecisions }) => {
      expect(
        isAutonomousSourcingLowApprovalPause(cycles, {
          pauseLowApprovalCycleCount: cycleCount,
          pauseLowApprovalMaxPercent: maxApprovalPercent,
          pauseLowApprovalMinDecisions: minDecisions,
        }),
      ).toBe(expected);
    },
  );
});

describe("the share of a cycle that is decided", () => {
  it("does not start at 79 percent and starts at 80", () => {
    expect(
      isAutonomousSourcingCycleDecidedEnough({ decided: 79, waiting: 21 }, 80),
    ).toBe(false);
    expect(
      isAutonomousSourcingCycleDecidedEnough({ decided: 80, waiting: 20 }, 80),
    ).toBe(true);
  });
});

describe("the pause a Role gets", () => {
  it("is the first reason that holds, whatever else holds", () => {
    const everything = facts({
      endedCycles: [
        { approved: 0, cycleNumber: 2, decided: 10, queuedCount: 20 },
        { approved: 0, cycleNumber: 1, decided: 10, queuedCount: 20 },
      ],
      latestEndedCycleNumber: 2,
      monthlyCapReached: true,
      roleActive: false,
      roleBrain: { currentVersionId: "v2", latestApprovedVersionId: "v1" },
      targetsExhausted: true,
      undecidedTotal: 151,
    });
    expect(firstAutonomousSourcingPauseReason(everything, rule)).toBe(
      "role_inactive",
    );
    expect(
      firstAutonomousSourcingPauseReason(
        { ...everything, roleActive: true },
        rule,
      ),
    ).toBe("role_brain_not_approved");
    expect(
      firstAutonomousSourcingPauseReason(
        {
          ...everything,
          roleActive: true,
          roleBrain: { currentVersionId: "v1", latestApprovedVersionId: "v1" },
        },
        rule,
      ),
    ).toBe("monthly_cap_reached");
    expect(
      firstAutonomousSourcingPauseReason(
        {
          ...everything,
          monthlyCapReached: false,
          roleActive: true,
          roleBrain: { currentVersionId: "v1", latestApprovedVersionId: "v1" },
        },
        rule,
      ),
    ).toBe("targets_exhausted");
    expect(
      firstAutonomousSourcingPauseReason(
        {
          ...everything,
          monthlyCapReached: false,
          roleActive: true,
          roleBrain: { currentVersionId: "v1", latestApprovedVersionId: "v1" },
          targetsExhausted: false,
        },
        rule,
      ),
    ).toBe("queue_full");
    expect(
      firstAutonomousSourcingPauseReason(
        {
          ...everything,
          monthlyCapReached: false,
          roleActive: true,
          roleBrain: { currentVersionId: "v1", latestApprovedVersionId: "v1" },
          targetsExhausted: false,
          undecidedTotal: 150,
        },
        rule,
      ),
    ).toBe("low_approval");
  });

  it("treats a Role Brain that was never approved or changed since as not approved", () => {
    for (const roleBrain of [
      { currentVersionId: null, latestApprovedVersionId: null },
      { currentVersionId: "v1", latestApprovedVersionId: null },
      { currentVersionId: "v2", latestApprovedVersionId: "v1" },
    ]) {
      expect(
        firstAutonomousSourcingPauseReason(facts({ roleBrain }), rule),
      ).toBe("role_brain_not_approved");
    }
  });

  it("pauses the queue at 151 waiting and not at 150", () => {
    expect(
      firstAutonomousSourcingPauseReason(facts({ undecidedTotal: 150 }), rule),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(facts({ undecidedTotal: 151 }), rule),
    ).toBe("queue_full");
  });

  it("lets one more cycle run after a Resume of the queue pause, then pauses again", () => {
    const resumed = {
      reason: "queue_full",
      cycleNumber: 3,
    } as const;
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          latestEndedCycleNumber: 3,
          override: resumed,
          undecidedTotal: 400,
        }),
        rule,
      ),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          latestEndedCycleNumber: 4,
          override: resumed,
          undecidedTotal: 400,
        }),
        rule,
      ),
    ).toBe("queue_full");
  });

  it("does not let a Resume of the approval pause cover the queue", () => {
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          latestEndedCycleNumber: 3,
          override: { cycleNumber: 3, reason: "low_approval" },
          undecidedTotal: 151,
        }),
        rule,
      ),
    ).toBe("queue_full");
  });

  it("pauses for approval only on two low cycles, and a Resume covers the cycles it saw", () => {
    const low = (cycleNumber: number) => ({
      approved: 0,
      cycleNumber,
      decided: 10,
      queuedCount: 20,
    });
    expect(
      firstAutonomousSourcingPauseReason(
        facts({ endedCycles: [low(2)], latestEndedCycleNumber: 2 }),
        rule,
      ),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(
        facts({ endedCycles: [low(2), low(1)], latestEndedCycleNumber: 2 }),
        rule,
      ),
    ).toBe("low_approval");
    const resumed = { cycleNumber: 2, reason: "low_approval" } as const;
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(2), low(1)],
          latestEndedCycleNumber: 2,
          override: resumed,
        }),
        rule,
      ),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(3), low(2), low(1)],
          latestEndedCycleNumber: 3,
          override: resumed,
        }),
        rule,
      ),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(4), low(3), low(2), low(1)],
          latestEndedCycleNumber: 4,
          override: resumed,
        }),
        rule,
      ),
    ).toBe("low_approval");
  });

  it("pauses after one low cycle when the policy says one, and not after two when it says three", () => {
    const low = (cycleNumber: number) => ({
      approved: 0,
      cycleNumber,
      decided: 10,
      queuedCount: 20,
    });
    const one = { ...rule, pauseLowApprovalCycleCount: 1 };
    const three = { ...rule, pauseLowApprovalCycleCount: 3 };
    expect(
      firstAutonomousSourcingPauseReason(
        facts({ endedCycles: [low(1)], latestEndedCycleNumber: 1 }),
        one,
      ),
    ).toBe("low_approval");
    expect(
      firstAutonomousSourcingPauseReason(
        facts({ endedCycles: [low(1)], latestEndedCycleNumber: 1 }),
        rule,
      ),
    ).toBeNull();
    const twoLow = facts({
      endedCycles: [low(2), low(1)],
      latestEndedCycleNumber: 2,
    });
    expect(firstAutonomousSourcingPauseReason(twoLow, three)).toBeNull();
    expect(
      decideAutonomousSourcingAdvance(
        { ...twoLow, latestCycle: decidedCycle },
        three,
      ),
    ).toEqual({ action: "start", clear: null, trigger: "threshold" });
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(3), low(2), low(1)],
          latestEndedCycleNumber: 3,
        }),
        three,
      ),
    ).toBe("low_approval");
  });

  it("covers as many cycles after a Resume as the policy counts", () => {
    const low = (cycleNumber: number) => ({
      approved: 0,
      cycleNumber,
      decided: 10,
      queuedCount: 20,
    });
    const resumed = { cycleNumber: 2, reason: "low_approval" } as const;
    const one = { ...rule, pauseLowApprovalCycleCount: 1 };
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(2), low(1)],
          latestEndedCycleNumber: 2,
          override: resumed,
        }),
        one,
      ),
    ).toBeNull();
    expect(
      firstAutonomousSourcingPauseReason(
        facts({
          endedCycles: [low(3), low(2), low(1)],
          latestEndedCycleNumber: 3,
          override: resumed,
        }),
        one,
      ),
    ).toBe("low_approval");
  });

  it("does not count ten rejected reject-sample decisions as a low cycle", () => {
    expect(
      isAutonomousSourcingLowApprovalPause(
        [
          { approved: 0, decided: 0, queuedCount: 20 },
          { approved: 0, decided: 0, queuedCount: 20 },
        ],
        rule,
      ),
    ).toBe(false);
  });

  it("counts two empty cycles", () => {
    expect(
      isAutonomousSourcingLowApprovalPause(
        [
          { approved: 0, decided: 0, queuedCount: 0 },
          { approved: 0, decided: 0, queuedCount: 0 },
        ],
        rule,
      ),
    ).toBe(true);
  });
});

describe("what the engine does for a Role", () => {
  it("skips a Role that is switched off", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ enabled: false, roleActive: false }),
        rule,
      ),
    ).toEqual({ action: "skip" });
  });

  it("waits for an open cycle or a build and reads no pause, even for an archived Role", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ cycleOpen: true, roleActive: false }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "waiting_for_cycle" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          buildActive: true,
          roleActive: false,
          storedPause: "queue_full",
        }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: null,
      state: "waiting_for_target_list_build",
    });
  });

  it("pauses before it waits for anything else", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          companyBrainCurrent: false,
          roleActive: false,
          searchActive: true,
        }),
        rule,
      ),
    ).toEqual({ action: "pause", reason: "role_inactive" });
  });

  it("clears a stored pause whose cause has gone and goes on", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ searchActive: true, storedPause: "queue_full" }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: "queue_full",
      state: "waiting_for_sourcing_run",
    });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ companyBrainCurrent: false }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "company_brain_missing" });
  });

  it("waits for the client's stage after the Company Brain and before a search", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ clientStageKnown: false, searchActive: true }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "client_stage_unknown" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ clientStageKnown: false, companyBrainCurrent: false }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "company_brain_missing" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ clientStageKnown: false, storedPause: "queue_full" }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: "queue_full",
      state: "client_stage_unknown",
    });
  });

  it("never starts a cycle for a client whose stage is unknown", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...afterFirstCycle, clientStageKnown: false }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "client_stage_unknown" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ clientStageKnown: false, latestCycle: null }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "client_stage_unknown" });
  });

  it("waits for a seniority band after a Company Brain, and before a search or a start", () => {
    const bandless = { seniorityBandPresent: false };
    expect(decideAutonomousSourcingAdvance(facts(bandless), rule)).toEqual({
      action: "wait",
      clear: null,
      state: "seniority_band_missing",
    });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...bandless, companyBrainCurrent: false }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "company_brain_missing" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...bandless, searchActive: true, storedPause: "queue_full" }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: "queue_full",
      state: "seniority_band_missing",
    });
    // The first start and a threshold start are both held back, and a pause still comes first.
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          ...bandless,
          endedCycles: [
            { approved: 8, cycleNumber: 1, decided: 10, queuedCount: 10 },
          ],
          latestCycle: { decided: 10, sampleSettled: true, waiting: 0 },
          latestEndedCycleNumber: 1,
        }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: null,
      state: "seniority_band_missing",
    });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...bandless, roleActive: false }),
        rule,
      ),
    ).toEqual({ action: "pause", reason: "role_inactive" });
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...bandless, cycleOpen: true }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "waiting_for_cycle" });
  });

  it("starts the first cycle since the switch was turned on, retrying a refused one", () => {
    expect(decideAutonomousSourcingAdvance(idle, rule)).toEqual({
      action: "start",
      clear: null,
      trigger: "switch_on",
    });
  });

  it("starts a threshold cycle at 80 percent decided and not at 79", () => {
    expect(decideAutonomousSourcingAdvance(afterFirstCycle, rule)).toEqual({
      action: "start",
      clear: null,
      trigger: "threshold",
    });
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          ...afterFirstCycle,
          latestCycle: { decided: 79, sampleSettled: true, waiting: 21 },
        }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: null,
      state: "waiting_for_decisions",
    });
  });

  it("waits for the reject sample to be drawn before it reads the share", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          ...afterFirstCycle,
          latestCycle: { decided: 100, sampleSettled: false, waiting: 0 },
        }),
        rule,
      ),
    ).toEqual({
      action: "wait",
      clear: null,
      state: "waiting_for_decisions",
    });
  });

  it("starts a cycle that showed nothing", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({
          ...afterFirstCycle,
          latestCycle: { decided: 0, sampleSettled: true, waiting: 0 },
        }),
        rule,
      ),
    ).toEqual({ action: "start", clear: null, trigger: "threshold" });
  });

  it("waits for a learning run in flight and starts once it ends", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...afterFirstCycle, learningRunActive: true }),
        rule,
      ),
    ).toEqual({ action: "wait", clear: null, state: "waiting_for_learning" });
  });

  it("starts after a pause is cleared in the same visit", () => {
    expect(
      decideAutonomousSourcingAdvance(
        facts({ ...afterFirstCycle, storedPause: "targets_exhausted" }),
        rule,
      ),
    ).toEqual({
      action: "start",
      clear: "targets_exhausted",
      trigger: "threshold",
    });
  });
});

describe("Run next cycle now", () => {
  it("is refused at 9 decisions and allowed at 10", () => {
    expect(
      autonomousSourcingRunNowRefusal(
        { decisionsSinceCycle: 9, learningRunActive: false },
        10,
      ),
    ).toBe("too_few_decisions");
    expect(
      autonomousSourcingRunNowRefusal(
        { decisionsSinceCycle: 10, learningRunActive: false },
        10,
      ),
    ).toBeNull();
  });

  it("does not ask for decisions before the first cycle since the switch", () => {
    expect(
      autonomousSourcingRunNowRefusal(
        { decisionsSinceCycle: null, learningRunActive: false },
        10,
      ),
    ).toBeNull();
  });

  it("is refused while a learning run is in flight, after the decisions are counted", () => {
    expect(
      autonomousSourcingRunNowRefusal(
        { decisionsSinceCycle: 12, learningRunActive: true },
        10,
      ),
    ).toBe("waiting_for_learning");
    expect(
      autonomousSourcingRunNowRefusal(
        { decisionsSinceCycle: 3, learningRunActive: true },
        10,
      ),
    ).toBe("too_few_decisions");
  });
});
