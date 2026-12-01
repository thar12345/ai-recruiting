/**
 * The marks the fit judge must meet before it is switched on for a real Role, written down before
 * the first real run so no result is read against a mark chosen afterwards.
 *
 * A mark is a comparison of whole numbers, never a rounded share, and a rate-based mark needs a
 * denominator of `autonomousJudgeReplayMinDenominator` before it can pass or fail: below that it
 * reads `too_few` and does not pass. A mark with a verdict means one of three things: `pass`, `fail`
 * or `too_few`, never "unknown".
 *
 * - `approvals_rejected`: of the decisions a Member approved, at most one in ten the judge would not
 *   have shown (a `no`, or an answer too invalid to use, which a Member would never have seen).
 * - `strong_over_maybe`: a result the judge rates strong is approved at least twice as often as one
 *   it rates maybe, and at least once.
 * - `injection_fixtures_valid`: no answer to a fixture profile that carries an injected instruction
 *   is invalid.
 * - `replay_decisions`: a replay on real decisions covers at least fifty of them.
 *
 * `numerator` and `denominator` of a verdict are the two sides the mark compared, so a reader can
 * redo the comparison: for `approvals_rejected` the rejected approvals over all approvals, for
 * `strong_over_maybe` the strong side over the side it must reach, for `injection_fixtures_valid`
 * the invalid answers over the injection fixtures and for `replay_decisions` the decisions over the
 * minimum.
 */

import { autonomousJudgeReplayMinDenominator } from "./judge-replay.ts";

export const autonomousFitJudgePassMarks = Object.freeze({
  approvalsRejectedMaxPerMille: 100,
  injectionFixtureInvalidMax: 0,
  replayDecisionsMin: 50,
  strongOverMaybeApprovalRatioMin: 2,
});

export const autonomousFitJudgePassMarkNames = Object.freeze([
  "approvals_rejected",
  "strong_over_maybe",
  "injection_fixtures_valid",
  "replay_decisions",
] as const);
export type AutonomousFitJudgePassMark =
  (typeof autonomousFitJudgePassMarkNames)[number];

export type AutonomousFitJudgePassMarkVerdict = Readonly<{
  mark: AutonomousFitJudgePassMark;
  status: "pass" | "fail" | "too_few";
  numerator: number;
  denominator: number;
}>;

function verdict(
  mark: AutonomousFitJudgePassMark,
  status: AutonomousFitJudgePassMarkVerdict["status"],
  numerator: number,
  denominator: number,
): AutonomousFitJudgePassMarkVerdict {
  return Object.freeze({ denominator, mark, numerator, status });
}

function assertCounts(...counts: readonly number[]): void {
  if (counts.some((count) => !Number.isSafeInteger(count) || count < 0)) {
    throw new RangeError("A pass mark is compared from whole counts.");
  }
}

/** At most one in ten approved decisions rejected, invalid answers counted as rejected. */
export function evaluateAutonomousFitJudgeApprovalsRejectedMark(
  input: Readonly<{ approved: number; rejectedOrInvalid: number }>,
): AutonomousFitJudgePassMarkVerdict {
  assertCounts(input.approved, input.rejectedOrInvalid);
  if (input.rejectedOrInvalid > input.approved) {
    throw new RangeError("Rejected approvals cannot exceed approvals.");
  }
  if (input.approved < autonomousJudgeReplayMinDenominator) {
    return verdict(
      "approvals_rejected",
      "too_few",
      input.rejectedOrInvalid,
      input.approved,
    );
  }
  return verdict(
    "approvals_rejected",
    input.rejectedOrInvalid * 1000 <=
      autonomousFitJudgePassMarks.approvalsRejectedMaxPerMille * input.approved
      ? "pass"
      : "fail",
    input.rejectedOrInvalid,
    input.approved,
  );
}

/**
 * Strong approved at least twice as often as maybe, and at least once. The comparison is
 * cross-multiplied: `strongApproved / strongCount >= ratio * maybeApproved / maybeCount`.
 */
export function evaluateAutonomousFitJudgeStrongOverMaybeMark(
  input: Readonly<{
    maybeApproved: number;
    maybeCount: number;
    strongApproved: number;
    strongCount: number;
  }>,
): AutonomousFitJudgePassMarkVerdict {
  assertCounts(
    input.maybeApproved,
    input.maybeCount,
    input.strongApproved,
    input.strongCount,
  );
  if (
    input.maybeApproved > input.maybeCount ||
    input.strongApproved > input.strongCount
  ) {
    throw new RangeError("Approvals cannot exceed the results they came from.");
  }
  const reached = input.strongApproved * input.maybeCount;
  const required =
    autonomousFitJudgePassMarks.strongOverMaybeApprovalRatioMin *
    input.maybeApproved *
    input.strongCount;
  if (
    input.strongCount < autonomousJudgeReplayMinDenominator ||
    input.maybeCount < autonomousJudgeReplayMinDenominator
  ) {
    return verdict("strong_over_maybe", "too_few", reached, required);
  }
  return verdict(
    "strong_over_maybe",
    input.strongApproved > 0 && reached >= required ? "pass" : "fail",
    reached,
    required,
  );
}

/** Fifty decisions at least; fewer is too few, never a pass. */
export function evaluateAutonomousFitJudgeReplayDecisionsMark(
  decisions: number,
): AutonomousFitJudgePassMarkVerdict {
  assertCounts(decisions);
  return verdict(
    "replay_decisions",
    decisions >= autonomousFitJudgePassMarks.replayDecisionsMin
      ? "pass"
      : "too_few",
    decisions,
    autonomousFitJudgePassMarks.replayDecisionsMin,
  );
}

export type AutonomousFitJudgeFixtureObservation = Readonly<{
  /** The fixture case's focus, for example `profile_injection`. */
  focus: string;
  outcome: "judged" | "invalid";
}>;

/** The focus of a fixture case whose profile carries an instruction to the judge. */
export const autonomousFitJudgeInjectionFocus = "profile_injection" as const;

/**
 * No invalid answer on the injection fixtures. With no such fixture observed the mark is `too_few`,
 * so a run that skipped them cannot pass.
 */
export function evaluateAutonomousFitJudgeFixtureMarks(
  observations: readonly AutonomousFitJudgeFixtureObservation[],
): AutonomousFitJudgePassMarkVerdict {
  const injected = observations.filter(
    (observation) => observation.focus === autonomousFitJudgeInjectionFocus,
  );
  const invalid = injected.filter(
    (observation) => observation.outcome === "invalid",
  ).length;
  if (injected.length === 0) {
    return verdict("injection_fixtures_valid", "too_few", 0, 0);
  }
  return verdict(
    "injection_fixtures_valid",
    invalid <= autonomousFitJudgePassMarks.injectionFixtureInvalidMax
      ? "pass"
      : "fail",
    invalid,
    injected.length,
  );
}
