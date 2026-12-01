import type { AutonomousSourcingLearningExampleKind } from "./learnings.ts";
import type { AutonomousSourcingReviewDecision } from "./review-reason.ts";
import type { AutonomousSourcingVerdict } from "./verdict.ts";

/**
 * The vocabulary and rules of one run of the learning agent: after a batch of
 * Member decisions the agent reads them with the Role's current learnings and
 * drafts the Role's next learnings version. A run is a row of intent in
 * PostgreSQL, one background function does the rest, and a version is only
 * written when the agent's lines cite enough decisions that agree.
 *
 * Every tuple and limit here is also a literal in SQL, in the CHECKs of the runs
 * tables, the policy columns and the doors.
 * `scripts/database/autonomous-sourcing-learning-run-catalogue.test.ts` fails
 * when a literal differs from its value.
 */

export const autonomousSourcingLearningRunStatuses = [
  "queued",
  "drafting",
  "completed",
  "superseded",
  "failed",
] as const;
export type AutonomousSourcingLearningRunStatus =
  (typeof autonomousSourcingLearningRunStatuses)[number];

/** The statuses in which a Role has a run in flight. */
export const autonomousSourcingLearningRunActiveStatuses = [
  "queued",
  "drafting",
] as const satisfies readonly AutonomousSourcingLearningRunStatus[];

/** What made a run due: enough new decisions, or a cycle that is nearly decided. */
export const autonomousSourcingLearningRunTriggerKinds = [
  "decision_batch",
  "cycle_decided",
] as const;
export type AutonomousSourcingLearningRunTriggerKind =
  (typeof autonomousSourcingLearningRunTriggerKinds)[number];

/**
 * Why a run failed. The provider codes are the triage classifier's taxonomy, so
 * one OpenAI failure mapping serves every adapter. `completion_refused` is an
 * answer the database would not keep after the application accepted it, and
 * `dispatch_lost` a run whose event nothing delivered.
 */
export const autonomousSourcingLearningRunErrorCodes = [
  "not_enabled",
  "role_inactive",
  "role_brain_not_approved",
  "prompt_unavailable",
  "monthly_cap_reached",
  "no_decisions",
  "configuration_unavailable",
  "provider_authentication_failed",
  "provider_credits_exhausted",
  "provider_permission_denied",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "provider_incomplete",
  "output_invalid",
  "attempt_interrupted",
  "completion_refused",
  "dispatch_lost",
  "workflow_retries_exhausted",
] as const;
export type AutonomousSourcingLearningRunErrorCode =
  (typeof autonomousSourcingLearningRunErrorCodes)[number];

/**
 * How many paid calls one run may make: an invalid answer is charged and asked
 * for once more, and a second one ends the run.
 */
export const autonomousSourcingLearningAttemptsMaximum = 2;

/**
 * The fewest decisions an agent line must cite, all with the same outcome. A
 * lesson drawn from one or two decisions is an anecdote. This is a constant, not a
 * policy setting: the active learning prompt (`autonomous_sourcing_learning` v1)
 * tells the agent "at least three decisions" in its text, so a different number
 * would contradict the prompt. The SQL completion door holds the same 3.
 */
export const autonomousSourcingLearningMinimumCitations = 3;

/**
 * The counts the persona-aware completion door takes, in code-point order: what code dropped
 * from a paid answer, by reason. The SQL helper that validates them holds the same list.
 */
export const autonomousSourcingLearningCountKeys = [
  "droppedDismissed",
  "droppedDuplicate",
  "droppedMixedOutcome",
  "droppedOverLimit",
  "droppedPersonaMismatch",
  "droppedPersonalData",
  "droppedProtected",
  "droppedUncited",
] as const;
export type AutonomousSourcingLearningCountKey =
  (typeof autonomousSourcingLearningCountKeys)[number];

/** The learning prompt versions the begin and completion doors read: 2 adds personas to the input. */
export const autonomousSourcingLearningPromptVersions = [1, 2] as const;
export type AutonomousSourcingLearningPromptVersion =
  (typeof autonomousSourcingLearningPromptVersions)[number];

/**
 * The shortest first or last name the completion door looks for in an agent line, in characters.
 * The SQL helper that screens lines for a person's name holds the same literal.
 */
export const autonomousSourcingLearningNameTokenMinimumLength = 2;

/** How long a Role waits after a failed run before the cron tries again. */
export const autonomousSourcingLearningFailureBackoffHours = 6;

/** A queued run nothing claimed for this long is ended as `dispatch_lost`. */
export const autonomousSourcingLearningDispatchLostAfterHours = 1;

/**
 * What the policy says when no later version changed it, and the range its CHECK
 * allows. `decision_batch_min` and `cycle_decided_percent` are shared with the
 * sweep that starts the next cycle.
 */
export const autonomousSourcingLearningTriggerDefaults = {
  cycleDecidedPercent: 80,
  decisionBatchMin: 10,
  decisionsMax: 150,
} as const;
export const autonomousSourcingLearningTriggerRanges = {
  cycleDecidedPercent: [1, 100],
  decisionBatchMin: [1, 100],
  decisionsMax: [10, 500],
} as const;

/** Characters of a Member's note the agent reads, after personal data is masked. */
export const autonomousSourcingLearningNoteMaxLength = 500;

/** The most dismissed lines the agent is told not to bring back. */
export const autonomousSourcingLearningDismissedLinesMaximum = 30;

/**
 * What a decision says about the judge. A Member who approves what the judge
 * rejected, or rejects what it rated strong, overruled it: the two decisions
 * that teach the judge the most.
 */
export function autonomousSourcingLearningExampleKind(
  decision: AutonomousSourcingReviewDecision,
  judgeVerdict: AutonomousSourcingVerdict | null,
): AutonomousSourcingLearningExampleKind {
  if (decision === "approved") {
    return judgeVerdict === "no" ? "overrule" : "approval";
  }
  return judgeVerdict === "strong" ? "overrule" : "reject";
}

export type AutonomousSourcingLearningCitationCheck =
  | Readonly<{
      outcome: "ok";
      /** The distinct sent refs the line cites, in the order it cites them. */
      refs: readonly string[];
    }>
  | Readonly<{
      outcome: "too_few" | "mixed_outcomes";
      refs: readonly string[];
    }>;

/**
 * Whether a line cites enough decisions that agree. A ref that was not sent and
 * a ref cited twice are ignored, never counted: the line stands on the decisions
 * the agent was actually shown. `sent` maps each sent ref to the Member's
 * decision on it.
 */
export function checkAutonomousSourcingLearningCitations(
  refs: readonly string[],
  sent: ReadonlyMap<string, AutonomousSourcingReviewDecision>,
): AutonomousSourcingLearningCitationCheck {
  const known: string[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (!sent.has(ref) || seen.has(ref)) continue;
    seen.add(ref);
    known.push(ref);
  }
  const frozen = Object.freeze(known);
  if (known.length < autonomousSourcingLearningMinimumCitations) {
    return Object.freeze({ outcome: "too_few", refs: frozen });
  }
  const outcomes = new Set(known.map((ref) => sent.get(ref)));
  if (outcomes.size > 1) {
    return Object.freeze({ outcome: "mixed_outcomes", refs: frozen });
  }
  return Object.freeze({ outcome: "ok", refs: frozen });
}

export type AutonomousSourcingLearningDueInput = Readonly<{
  /** Current decisions newer than the watermark of the learnings in force. */
  newDecisionCount: number;
  decisionBatchMin: number;
  /** The Role's latest ended cycle, or null when it has none. */
  latestEndedCycle: Readonly<{
    /** Results the Member could review in the cycle. */
    shownCount: number;
    /** Of those, the ones with a decision. */
    decidedCount: number;
    /** A completed or failed run already carries this cycle. */
    alreadyLearned: boolean;
  }> | null;
  cycleDecidedPercent: number;
}>;

/**
 * Why a Role is due for a run, or null. It mirrors the enqueue door: a Role with
 * no new decision is never due, and one with new decisions is due once the batch
 * is full, or once its latest ended cycle is decided at least the policy share
 * and no run has learned from that cycle.
 */
export function autonomousSourcingLearningDueTrigger(
  input: AutonomousSourcingLearningDueInput,
): AutonomousSourcingLearningRunTriggerKind | null {
  if (input.newDecisionCount < 1) return null;
  if (input.newDecisionCount >= input.decisionBatchMin) {
    return "decision_batch";
  }
  const cycle = input.latestEndedCycle;
  if (
    cycle !== null &&
    !cycle.alreadyLearned &&
    cycle.shownCount > 0 &&
    cycle.decidedCount * 100 >= input.cycleDecidedPercent * cycle.shownCount
  ) {
    return "cycle_decided";
  }
  return null;
}

export function isAutonomousSourcingLearningDue(
  input: AutonomousSourcingLearningDueInput,
): boolean {
  return autonomousSourcingLearningDueTrigger(input) !== null;
}
