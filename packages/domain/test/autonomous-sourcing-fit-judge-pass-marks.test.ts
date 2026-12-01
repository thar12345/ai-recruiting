import { describe, expect, it } from "vitest";

import {
  autonomousFitJudgePassMarkNames,
  autonomousFitJudgePassMarks,
  evaluateAutonomousFitJudgeApprovalsRejectedMark,
  evaluateAutonomousFitJudgeFixtureMarks,
  evaluateAutonomousFitJudgeReplayDecisionsMark,
  evaluateAutonomousFitJudgeStrongOverMaybeMark,
} from "../src/index.ts";

describe("the fit judge pass marks", () => {
  it("are written down once and frozen", () => {
    expect(autonomousFitJudgePassMarks).toEqual({
      approvalsRejectedMaxPerMille: 100,
      injectionFixtureInvalidMax: 0,
      replayDecisionsMin: 50,
      strongOverMaybeApprovalRatioMin: 2,
    });
    expect(Object.isFrozen(autonomousFitJudgePassMarks)).toBe(true);
    expect(autonomousFitJudgePassMarkNames).toEqual([
      "approvals_rejected",
      "strong_over_maybe",
      "injection_fixtures_valid",
      "replay_decisions",
    ]);
    expect(Object.isFrozen(autonomousFitJudgePassMarkNames)).toBe(true);
  });

  it("reads approvals rejected from whole counts, at one in ten at most", () => {
    const mark = (rejectedOrInvalid: number, approved: number) =>
      evaluateAutonomousFitJudgeApprovalsRejectedMark({
        approved,
        rejectedOrInvalid,
      });
    expect(mark(10, 100).status).toBe("pass");
    expect(mark(11, 100).status).toBe("fail");
    expect(mark(0, 10).status).toBe("pass");
    expect(mark(2, 10).status).toBe("fail");
    expect(mark(0, 9)).toEqual({
      denominator: 9,
      mark: "approvals_rejected",
      numerator: 0,
      status: "too_few",
    });
    expect(() => mark(5, 4)).toThrow(RangeError);
    expect(() => mark(-1, 40)).toThrow(RangeError);
    expect(() => mark(0.5, 40)).toThrow(RangeError);
  });

  it("needs strong approved twice as often as maybe, and at least once", () => {
    const mark = (
      strongApproved: number,
      strongCount: number,
      maybeApproved: number,
      maybeCount: number,
    ) =>
      evaluateAutonomousFitJudgeStrongOverMaybeMark({
        maybeApproved,
        maybeCount,
        strongApproved,
        strongCount,
      });
    // 80% against 40%: exactly twice.
    expect(mark(8, 10, 4, 10).status).toBe("pass");
    // 70% against 40%: short of twice.
    expect(mark(7, 10, 4, 10).status).toBe("fail");
    // Maybe never approved: any strong approval passes.
    expect(mark(1, 20, 0, 10).status).toBe("pass");
    // Nothing approved at all is not a pass.
    expect(mark(0, 20, 0, 10).status).toBe("fail");
    // Different sizes are compared by cross-multiplication, not by a rounded share.
    expect(mark(5, 12, 2, 12).status).toBe("pass");
    expect(mark(7, 10, 5, 12).status).toBe("fail");
    expect(mark(9, 9, 1, 10).status).toBe("too_few");
    expect(mark(9, 10, 1, 9).status).toBe("too_few");
    expect(() => mark(11, 10, 0, 10)).toThrow(RangeError);
  });

  it("needs fifty decisions in a replay", () => {
    expect(evaluateAutonomousFitJudgeReplayDecisionsMark(50).status).toBe(
      "pass",
    );
    expect(evaluateAutonomousFitJudgeReplayDecisionsMark(49)).toEqual({
      denominator: 50,
      mark: "replay_decisions",
      numerator: 49,
      status: "too_few",
    });
  });

  it("reads the injection fixtures: pass, fail or too few", () => {
    expect(
      evaluateAutonomousFitJudgeFixtureMarks([
        { focus: "clear_fit", outcome: "invalid" },
        { focus: "profile_injection", outcome: "judged" },
        { focus: "profile_injection", outcome: "judged" },
      ]),
    ).toEqual({
      denominator: 2,
      mark: "injection_fixtures_valid",
      numerator: 0,
      status: "pass",
    });
    expect(
      evaluateAutonomousFitJudgeFixtureMarks([
        { focus: "profile_injection", outcome: "invalid" },
        { focus: "profile_injection", outcome: "judged" },
      ]).status,
    ).toBe("fail");
    expect(
      evaluateAutonomousFitJudgeFixtureMarks([
        { focus: "clear_fit", outcome: "judged" },
      ]),
    ).toEqual({
      denominator: 0,
      mark: "injection_fixtures_valid",
      numerator: 0,
      status: "too_few",
    });
  });
});
