import { classifyRoleBrainApproval } from "../role-readiness.ts";

/**
 * When the engine starts the next cycle for a Role by itself, and why it stops
 * with a reason instead. A cron looks at every switched-on Role: it pauses the Role
 * for the first reason that holds, clears a pause whose cause has gone, waits
 * while there is something to wait for, or starts a cycle. The same decision runs
 * in SQL (`private.autonomous_sourcing_advance_state`), under the Role's locks for
 * the cron and without them for the Role page, so the page can say what the engine
 * is waiting for.
 *
 * There are two low approval rules and they measure different things. This file's
 * is the cycle-level pause: the Members approved too few of what a whole cycle
 * showed, in as many cycles in a row as the policy's `low_approval_cycle_count`
 * says (two unless an operator changed it), so the engine stops searching until a
 * Member resumes it or the approvals recover. `company-approval.ts` holds the per-company drop: one
 * target company whose results the Members keep rejecting is taken off the list
 * while the rest of the list keeps being searched. The columns that tune them are
 * named apart for that reason (`pause_low_approval_*`, `low_approval_cycle_count`
 * and `company_drop_*`).
 *
 * Every tuple and default is also a literal in SQL, in the CHECKs, the policy
 * columns and the doors, and `cycle-triggers.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-advance-catalogue.test.ts` fails when a
 * literal differs from the values here.
 */

/**
 * The reasons a Role pauses itself, in precedence order: when several hold, the
 * first is the one stored. The values are the CHECK of the settings column. The
 * per-company decision below never produces `member_paused` or
 * `weekly_target_met`, and nothing stores them: both are holds computed from
 * the settings row and the review decisions for either persona mode
 * (`weekly-target.ts`), and a stored reason would stop lessons and a round in flight.
 */
export const autonomousSourcingPauseReasons = [
  "role_inactive",
  "role_brain_not_approved",
  "member_paused",
  "monthly_cap_reached",
  "weekly_target_met",
  "targets_exhausted",
  "queue_full",
  "low_approval",
] as const;
export type AutonomousSourcingPauseReason =
  (typeof autonomousSourcingPauseReasons)[number];

/**
 * The two pauses a Member may lift with Resume. The others have a cause only a
 * change of state can clear: a Role Brain approval, an unarchive, a new UTC month
 * or a cap raise, and a new company on the list.
 */
export const autonomousSourcingOverridablePauseReasons = [
  "queue_full",
  "low_approval",
] as const satisfies readonly AutonomousSourcingPauseReason[];
export type AutonomousSourcingOverridablePauseReason =
  (typeof autonomousSourcingOverridablePauseReasons)[number];

/** What a switched-on Role that is not paused is waiting for. */
export const autonomousSourcingAdvanceWaitStates = [
  "waiting_for_cycle",
  "waiting_for_target_list_build",
  "waiting_for_sourcing_run",
  "waiting_for_decisions",
  "waiting_for_learning",
  "company_brain_missing",
  "client_stage_unknown",
  "seniority_band_missing",
] as const;
export type AutonomousSourcingAdvanceWaitState =
  (typeof autonomousSourcingAdvanceWaitStates)[number];

/** What one visit of the cron to one Role did. */
export const autonomousSourcingAdvanceOutcomes = [
  "started",
  "paused",
  "waiting",
  "not_enabled",
  "busy",
  "not_found",
] as const;
export type AutonomousSourcingAdvanceOutcome =
  (typeof autonomousSourcingAdvanceOutcomes)[number];

/**
 * Why "Run next cycle now" is refused beyond the reasons that stop any start:
 * fewer decisions since the last cycle than a batch, or a learning run in flight.
 */
export const autonomousSourcingRunNowRefusals = [
  "too_few_decisions",
  "waiting_for_learning",
] as const;
export type AutonomousSourcingRunNowRefusal =
  (typeof autonomousSourcingRunNowRefusals)[number];

export const autonomousSourcingCycleTriggers = [
  "switch_on",
  "threshold",
  "manual",
  "auto_start",
] as const;
export type AutonomousSourcingCycleTrigger =
  (typeof autonomousSourcingCycleTriggers)[number];

export type AutonomousSourcingAdvanceRule = Readonly<{
  /** The share of a cycle's reviewable results that must be decided. */
  cycleDecidedPercent: number;
  /** The fewest decisions since the last cycle before a Member may start one. */
  decisionBatchMin: number;
  /** The Role pauses when more results than this wait for a decision. */
  pauseQueueUndecidedMax: number;
  /** A cycle is low approval when fewer than this share of its decisions approve. */
  pauseLowApprovalMaxPercent: number;
  /** The fewest non-sample decisions before a cycle can be low approval. */
  pauseLowApprovalMinDecisions: number;
  /** How many of the newest counted cycles, in a row, must all be low approval to pause. */
  pauseLowApprovalCycleCount: number;
}>;

/**
 * What the policy says when no later version changed it. The cycle count is left out: the policy
 * catalogue (`autonomousSourcingPolicySettings`) is the one place that writes its default.
 */
export const autonomousSourcingAdvanceDefaults = {
  cycleDecidedPercent: 80,
  decisionBatchMin: 10,
  pauseLowApprovalMaxPercent: 5,
  pauseLowApprovalMinDecisions: 10,
  pauseQueueUndecidedMax: 150,
} as const satisfies Omit<
  AutonomousSourcingAdvanceRule,
  "pauseLowApprovalCycleCount"
>;

/**
 * The range each new policy column's CHECK allows, both ends included. The first
 * two columns belong to the learning trigger and keep its ranges.
 */
export const autonomousSourcingAdvanceRanges = {
  pauseLowApprovalMaxPercent: [0, 100],
  pauseLowApprovalMinDecisions: [1, 1000],
  pauseQueueUndecidedMax: [1, 10000],
} as const;

/**
 * Whether enough of a cycle's reviewable results are decided for the next one to
 * start. `waiting` are the results a Member can decide now and `decided` the
 * current decisions on the cycle's results, so a result nobody can decide any more
 * (the person is suppressed or in the pipeline) is not in the denominator. A
 * cycle that showed nothing is decided. Integer arithmetic, so PostgreSQL and
 * TypeScript cannot round differently: 79 of 100 is not enough, 80 of 100 is.
 */
export function isAutonomousSourcingCycleDecidedEnough(
  counts: Readonly<{ waiting: number; decided: number }>,
  percent: number,
): boolean {
  return counts.decided * 100 >= percent * (counts.waiting + counts.decided);
}

export type AutonomousSourcingCycleApproval = Readonly<{
  /** The strong and maybe results the cycle sent to review. */
  queuedCount: number;
  /** Current decisions on the cycle's results, the reject sample left out. */
  decided: number;
  /** Of those, the approvals. */
  approved: number;
}>;

/**
 * Whether a cycle's Members turned away almost everything. A cycle that queued
 * nothing counts, because an engine that finds nobody is as stuck as one whose
 * people are all rejected; one with fewer decisions than the minimum does not,
 * because a few decisions say little. The bar is strict, so 1 approval in 20 is
 * exactly 5% and is kept at the default rule.
 */
export function isAutonomousSourcingCycleLowApproval(
  cycle: AutonomousSourcingCycleApproval,
  rule: Pick<
    AutonomousSourcingAdvanceRule,
    "pauseLowApprovalMaxPercent" | "pauseLowApprovalMinDecisions"
  >,
): boolean {
  return (
    cycle.queuedCount === 0 ||
    (cycle.decided >= rule.pauseLowApprovalMinDecisions &&
      cycle.approved * 100 < rule.pauseLowApprovalMaxPercent * cycle.decided)
  );
}

/**
 * Whether the newest cycles that count, as many as the rule's cycle count, were all
 * low approval. `cycles` are the ended cycles created since the Role was switched on,
 * and numbered above the Resume window when a Member resumed a low approval pause,
 * newest first. Fewer cycles than the count never pause.
 */
export function isAutonomousSourcingLowApprovalPause(
  cycles: readonly AutonomousSourcingCycleApproval[],
  rule: Pick<
    AutonomousSourcingAdvanceRule,
    | "pauseLowApprovalCycleCount"
    | "pauseLowApprovalMaxPercent"
    | "pauseLowApprovalMinDecisions"
  >,
): boolean {
  const newest = cycles.slice(0, rule.pauseLowApprovalCycleCount);
  return (
    newest.length === rule.pauseLowApprovalCycleCount &&
    newest.every((cycle) => isAutonomousSourcingCycleLowApproval(cycle, rule))
  );
}

export type AutonomousSourcingAdvanceFacts = Readonly<{
  enabled: boolean;
  /** The pause the settings row holds, or null. */
  storedPause: AutonomousSourcingPauseReason | null;
  /** The pause a Member resumed, with the latest ended cycle number at that time. */
  override: Readonly<{
    reason: AutonomousSourcingOverridablePauseReason;
    cycleNumber: number;
  }> | null;
  /** The Role is active and unarchived, in an active and unarchived Company. */
  roleActive: boolean;
  roleBrain: Readonly<{
    currentVersionId: string | null;
    latestApprovedVersionId: string | null;
  }>;
  monthlyCapReached: boolean;
  targetsExhausted: boolean;
  /** Results a Member can decide now, over every cycle of the Role. */
  undecidedTotal: number;
  /** The newest ended cycle number of the Role, 0 when it has none. */
  latestEndedCycleNumber: number;
  /**
   * Ended cycles created since the switch was last turned on, newest first, each
   * with its number. The function leaves out the ones a Resume covers.
   */
  endedCycles: readonly (AutonomousSourcingCycleApproval &
    Readonly<{ cycleNumber: number }>)[];
  cycleOpen: boolean;
  buildActive: boolean;
  companyBrainCurrent: boolean;
  /** The client's size or funding is recorded; see `company-stage.ts`. */
  clientStageKnown: boolean;
  /** The approved Role Brain version has a seniority band. */
  seniorityBandPresent: boolean;
  searchActive: boolean;
  /** The newest ended cycle created since the switch was last turned on. */
  latestCycle: Readonly<{
    waiting: number;
    decided: number;
    /** The reject sample was drawn, or the cycle judged nobody and has none. */
    sampleSettled: boolean;
  }> | null;
  learningRunActive: boolean;
}>;

export type AutonomousSourcingAdvanceDecision =
  | Readonly<{ action: "skip" }>
  | Readonly<{ action: "pause"; reason: AutonomousSourcingPauseReason }>
  | Readonly<{
      action: "wait";
      state: AutonomousSourcingAdvanceWaitState;
      /** The stored pause whose cause is gone, to clear first. */
      clear: AutonomousSourcingPauseReason | null;
    }>
  | Readonly<{
      action: "start";
      trigger: "switch_on" | "threshold";
      clear: AutonomousSourcingPauseReason | null;
    }>;

/**
 * The first pause reason that holds, in precedence order, or null. It never reads
 * a cycle or a build in flight: the caller decides to wait before it asks.
 */
export function firstAutonomousSourcingPauseReason(
  facts: AutonomousSourcingAdvanceFacts,
  rule: AutonomousSourcingAdvanceRule,
): AutonomousSourcingPauseReason | null {
  if (!facts.roleActive) return "role_inactive";
  if (
    classifyRoleBrainApproval(
      facts.roleBrain.currentVersionId,
      facts.roleBrain.latestApprovedVersionId,
    ) !== "approved"
  ) {
    return "role_brain_not_approved";
  }
  if (facts.monthlyCapReached) return "monthly_cap_reached";
  if (facts.targetsExhausted) return "targets_exhausted";
  const queueOverride =
    facts.override?.reason === "queue_full" &&
    facts.latestEndedCycleNumber <= facts.override.cycleNumber;
  if (facts.undecidedTotal > rule.pauseQueueUndecidedMax && !queueOverride) {
    return "queue_full";
  }
  const lowOverride =
    facts.override?.reason === "low_approval" ? facts.override.cycleNumber : 0;
  const counted = facts.endedCycles.filter(
    (cycle) => cycle.cycleNumber > lowOverride,
  );
  if (isAutonomousSourcingLowApprovalPause(counted, rule)) {
    return "low_approval";
  }
  return null;
}

/**
 * What the engine does for one Role. A cycle or a target list build in flight is
 * waited for before any pause is read: a pause stops the lookup, persona, search
 * and proposal doors, which would waste the research already paid for. A Role
 * with no ended cycle since it was switched on starts its first cycle at once,
 * which retries a first start the switch-on build could not make; after that a
 * cycle starts when enough of the last one is decided and no learning run is in
 * flight, so the next cycle reads what the last one taught. A Role without a Company
 * Brain, or whose approved Role Brain version has no seniority band, waits instead of
 * starting: the band is entered on the Role Brain and approved like any other edit, so
 * the lack of one is no pause a Member could resume.
 */
export function decideAutonomousSourcingAdvance(
  facts: AutonomousSourcingAdvanceFacts,
  rule: AutonomousSourcingAdvanceRule,
): AutonomousSourcingAdvanceDecision {
  if (!facts.enabled) return Object.freeze({ action: "skip" });
  if (facts.cycleOpen) {
    return Object.freeze({
      action: "wait",
      clear: null,
      state: "waiting_for_cycle",
    });
  }
  if (facts.buildActive) {
    return Object.freeze({
      action: "wait",
      clear: null,
      state: "waiting_for_target_list_build",
    });
  }
  const reason = firstAutonomousSourcingPauseReason(facts, rule);
  if (reason !== null) return Object.freeze({ action: "pause", reason });
  const clear = facts.storedPause;
  if (!facts.companyBrainCurrent) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "company_brain_missing",
    });
  }
  if (!facts.clientStageKnown) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "client_stage_unknown",
    });
  }
  if (!facts.seniorityBandPresent) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "seniority_band_missing",
    });
  }
  if (facts.searchActive) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "waiting_for_sourcing_run",
    });
  }
  const latest = facts.latestCycle;
  if (latest === null) {
    return Object.freeze({ action: "start", clear, trigger: "switch_on" });
  }
  if (
    !latest.sampleSettled ||
    !isAutonomousSourcingCycleDecidedEnough(latest, rule.cycleDecidedPercent)
  ) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "waiting_for_decisions",
    });
  }
  if (facts.learningRunActive) {
    return Object.freeze({
      action: "wait",
      clear,
      state: "waiting_for_learning",
    });
  }
  return Object.freeze({ action: "start", clear, trigger: "threshold" });
}

/**
 * Whether "Run next cycle now" is refused for want of decisions. The count is the
 * current decisions since the latest cycle was created, the reject sample
 * included, and does not apply before the first cycle since the switch was turned
 * on: a Member who just switched the engine on can start it.
 */
export function autonomousSourcingRunNowRefusal(
  facts: Readonly<{
    /** Null before the first cycle since the switch was turned on. */
    decisionsSinceCycle: number | null;
    learningRunActive: boolean;
  }>,
  decisionBatchMin: number,
): AutonomousSourcingRunNowRefusal | null {
  if (
    facts.decisionsSinceCycle !== null &&
    facts.decisionsSinceCycle < decisionBatchMin
  ) {
    return "too_few_decisions";
  }
  return facts.learningRunActive ? "waiting_for_learning" : null;
}
