import { describe, expect, it } from "vitest";

import {
  autonomousSourcingFitJudgeBeginOutcomes,
  autonomousSourcingFitJudgeCapability,
  autonomousSourcingFitJudgeCloseOutcomes,
  autonomousSourcingFitJudgeMaximumAttempts,
  autonomousSourcingFitJudgeMaximumTurns,
  autonomousSourcingFitJudgePinOutcomes,
  autonomousSourcingFitJudgePlanOutcomes,
  autonomousSourcingFitJudgeSettleKinds,
  autonomousSourcingFitJudgeSettleOutcomes,
  autonomousSourcingFitJudgeStageOutcomes,
} from "../src/index.js";

const lists = {
  autonomousSourcingFitJudgeBeginOutcomes,
  autonomousSourcingFitJudgeCloseOutcomes,
  autonomousSourcingFitJudgePinOutcomes,
  autonomousSourcingFitJudgePlanOutcomes,
  autonomousSourcingFitJudgeSettleKinds,
  autonomousSourcingFitJudgeSettleOutcomes,
  autonomousSourcingFitJudgeStageOutcomes,
};

describe("autonomous sourcing fit judge", () => {
  it("names the capability its prompt row carries", () => {
    expect(autonomousSourcingFitJudgeCapability).toBe(
      "autonomous_sourcing_fit_judge",
    );
  });

  it("pins the closed lists of the judge's doors", () => {
    expect([...autonomousSourcingFitJudgePinOutcomes]).toEqual([
      "pinned",
      "replayed",
      "unavailable",
      "stale",
      "not_found",
    ]);
    expect([...autonomousSourcingFitJudgeStageOutcomes]).toEqual([
      "loaded",
      "prompt_unavailable",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingFitJudgePlanOutcomes]).toEqual([
      "planned",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingFitJudgeBeginOutcomes]).toEqual([
      "admitted",
      "invalid_request",
      "stale",
      "not_found",
      "already_settled",
      "busy",
      "repair_unavailable",
      "role_inactive",
      "prompt_unavailable",
      "cycle_cap_reached",
      "monthly_cap_reached",
    ]);
    expect([...autonomousSourcingFitJudgeSettleOutcomes]).toEqual([
      "settled",
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ]);
    expect([...autonomousSourcingFitJudgeSettleKinds]).toEqual([
      "answered",
      "repair_requested",
      "provider_failed",
      "judge_unavailable",
    ]);
    expect([...autonomousSourcingFitJudgeCloseOutcomes]).toEqual([
      "closed",
      "replayed",
      "invalid_state",
      "stale",
      "not_found",
    ]);
  });

  it("freezes every list and keeps its words distinct", () => {
    for (const list of Object.values(lists)) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });

  it("bounds a profile to two attempts of two calls", () => {
    expect(autonomousSourcingFitJudgeMaximumAttempts).toBe(2);
    expect(autonomousSourcingFitJudgeMaximumTurns).toBe(2);
  });
});
