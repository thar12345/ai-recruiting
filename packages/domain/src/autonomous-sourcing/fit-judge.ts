/**
 * The fit judge's doors: the closed lists of what each answers, so the application, the database
 * adapter and the worker doors read one vocabulary. The judge reads one profile per model call, so
 * a judgement batch of the fit judge holds exactly one result, and a profile gets at most two
 * attempts, each of at most two calls: the answer, then one repair turn for what code rejected.
 * Each tuple is also a literal in the outcomes of a door in SQL, and
 * `scripts/database/autonomous-sourcing-fit-judge-catalogue.test.ts` fails when a literal differs
 * from its value.
 */

/** The capability of the stored prompt the fit judge reads; the batch judge has its own. */
export const autonomousSourcingFitJudgeCapability =
  "autonomous_sourcing_fit_judge" as const;

/** What the door that pins the prompt on a round answers. It spends nothing. */
export const autonomousSourcingFitJudgePinOutcomes = Object.freeze([
  "pinned",
  "replayed",
  "unavailable",
  "stale",
  "not_found",
] as const);
export type AutonomousSourcingFitJudgePinOutcome =
  (typeof autonomousSourcingFitJudgePinOutcomes)[number];

/** What the door that reads the stage answers: the candidates to rank, or the batches still queued. */
export const autonomousSourcingFitJudgeStageOutcomes = Object.freeze([
  "loaded",
  "prompt_unavailable",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingFitJudgeStageOutcome =
  (typeof autonomousSourcingFitJudgeStageOutcomes)[number];

/** What the door that saves the plan answers; a repeat of the plan is `replayed`. */
export const autonomousSourcingFitJudgePlanOutcomes = Object.freeze([
  "planned",
  "replayed",
  "stale",
  "not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingFitJudgePlanOutcome =
  (typeof autonomousSourcingFitJudgePlanOutcomes)[number];

/**
 * What the door that admits one call answers. The last four end the judge stage with a stop reason:
 * the Role is inactive, the prompt was retired, or a cap would be crossed by one more call.
 * `repair_unavailable` is a repair turn the stored first turn does not allow.
 */
export const autonomousSourcingFitJudgeBeginOutcomes = Object.freeze([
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
] as const);
export type AutonomousSourcingFitJudgeBeginOutcome =
  (typeof autonomousSourcingFitJudgeBeginOutcomes)[number];

export const autonomousSourcingFitJudgeSettleOutcomes = Object.freeze([
  "settled",
  "replayed",
  "stale",
  "invalid_request",
  "not_found",
] as const);
export type AutonomousSourcingFitJudgeSettleOutcome =
  (typeof autonomousSourcingFitJudgeSettleOutcomes)[number];

/**
 * How a call ended. `repair_requested` is a first turn code could partly use, so the profile gets
 * one more turn; `judge_unavailable` is a judge that cannot be asked at all, which uses no attempt.
 */
export const autonomousSourcingFitJudgeSettleKinds = Object.freeze([
  "answered",
  "repair_requested",
  "provider_failed",
  "judge_unavailable",
] as const);
export type AutonomousSourcingFitJudgeSettleKind =
  (typeof autonomousSourcingFitJudgeSettleKinds)[number];

export const autonomousSourcingFitJudgeCloseOutcomes = Object.freeze([
  "closed",
  "replayed",
  "invalid_state",
  "stale",
  "not_found",
] as const);
export type AutonomousSourcingFitJudgeCloseOutcome =
  (typeof autonomousSourcingFitJudgeCloseOutcomes)[number];

/** A profile gets two attempts a round, so a rejected answer is retried from scratch once. */
export const autonomousSourcingFitJudgeMaximumAttempts = 2 as const;

/** An attempt is the answer and, when code rejected part of it, one repair turn. */
export const autonomousSourcingFitJudgeMaximumTurns = 2 as const;
