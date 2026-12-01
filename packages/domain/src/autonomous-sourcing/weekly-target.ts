import {
  addSendingCalendarDays,
  sendingDayNumber,
} from "../sending/day-policy.ts";
import { sendingPolicyDayAt } from "../sending/calendar.ts";
import {
  autonomousSourcingPauseReasons,
  type AutonomousSourcingAdvanceWaitState,
  type AutonomousSourcingPauseReason,
} from "./cycle-triggers.ts";

/**
 * The rules that hold the next round of a Role: a weekly approval target, and a Member's pause.
 * Neither is stored as the Role's `pause_reason`, because every round door and the learning sweep
 * stop on any stored reason, and a hold must not stop a round in flight, a review decision or a
 * lesson. Both are computed from the settings row and the review decisions, and the displayed pause
 * is the stored reason or the hold that comes first in `autonomousSourcingPauseReasons`.
 *
 * Each tuple is also a literal list in SQL, and `weekly-target.vectors.json` is executed by both.
 * `scripts/database/autonomous-sourcing-next-round-catalogue.test.ts` fails when a literal differs
 * from the values here.
 */

/** The two holds, in the order of `autonomousSourcingPauseReasons`. */
export const autonomousSourcingNextRoundHolds = Object.freeze([
  "member_paused",
  "weekly_target_met",
] as const satisfies readonly AutonomousSourcingPauseReason[]);
export type AutonomousSourcingNextRoundHold =
  (typeof autonomousSourcingNextRoundHolds)[number];

/** What a Member sees will happen to the Role next. */
export const autonomousSourcingNextRoundKinds = Object.freeze([
  "not_scheduled",
  "paused",
  "when_reviewed",
  "starting_shortly",
  "held_until_next_week",
] as const);
export type AutonomousSourcingNextRoundKind =
  (typeof autonomousSourcingNextRoundKinds)[number];

/** The weekly approval target a Member may set, both ends included. */
export const autonomousSourcingWeeklyTargetRange = Object.freeze([
  1, 50,
] as const);

/**
 * The Monday of the week that holds `at`, as a calendar date in `timeZone`. Weeks run from Monday
 * 00:00 to the next Monday 00:00 on the local clock. Null for an invalid instant or zone.
 */
export function autonomousSourcingWeekStartsOn(
  at: Date,
  timeZone: string,
): string | null {
  const day = sendingPolicyDayAt(at, timeZone);
  if (day.status !== "available") return null;
  const number = sendingDayNumber(day.value);
  if (number === null) return null;
  const isoWeekday = new Date(number * 86_400_000).getUTCDay() || 7;
  return addSendingCalendarDays(day.value, 1 - isoWeekday);
}

/**
 * The hold on the next round. A pause wins. The target holds once the approvals of the week reach
 * it, unless a Member's extra round is still unused.
 */
export function autonomousSourcingNextRoundHold(
  facts: Readonly<{
    memberPaused: boolean;
    approved: number;
    target: number;
    extraRoundOpen: boolean;
  }>,
): AutonomousSourcingNextRoundHold | null {
  if (facts.memberPaused) return "member_paused";
  if (facts.approved >= facts.target && !facts.extraRoundOpen) {
    return "weekly_target_met";
  }
  return null;
}

/** The pause a Member sees: the stored reason or the hold, whichever comes first in precedence. */
export function autonomousSourcingDisplayedPause(
  stored: AutonomousSourcingPauseReason | null,
  hold: AutonomousSourcingNextRoundHold | null,
): AutonomousSourcingPauseReason | null {
  if (hold === null) return stored;
  if (stored === null) return hold;
  return autonomousSourcingPauseReasons.indexOf(hold) <
    autonomousSourcingPauseReasons.indexOf(stored)
    ? hold
    : stored;
}

export type AutonomousSourcingNextRoundState =
  "not_enabled" | "paused" | "starting" | AutonomousSourcingAdvanceWaitState;

/**
 * What happens next for a Role, from whether it is switched on, the displayed pause and the state
 * of the advance read.
 */
export function nextAutonomousSourcingRound(
  facts: Readonly<{
    enabled: boolean;
    pauseReason: AutonomousSourcingPauseReason | null;
    state: AutonomousSourcingNextRoundState;
  }>,
): AutonomousSourcingNextRoundKind {
  if (!facts.enabled || facts.state === "not_enabled") return "not_scheduled";
  if (facts.pauseReason === "weekly_target_met") return "held_until_next_week";
  if (facts.pauseReason !== null || facts.state === "paused") return "paused";
  switch (facts.state) {
    case "waiting_for_cycle":
    case "waiting_for_decisions":
      return "when_reviewed";
    case "starting":
    case "waiting_for_learning":
    case "waiting_for_target_list_build":
    case "waiting_for_sourcing_run":
      return "starting_shortly";
    case "company_brain_missing":
    case "client_stage_unknown":
    case "seniority_band_missing":
      return "not_scheduled";
  }
}

/** What the door of a Member's pause answers. */
export const autonomousSourcingMemberPauseOutcomes = Object.freeze([
  "paused",
  "replayed",
  "already_paused",
  "not_enabled",
  "state_conflict",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const);
export type AutonomousSourcingMemberPauseOutcome =
  (typeof autonomousSourcingMemberPauseOutcomes)[number];

/** What the Resume door answers; the Member pause is lifted by it and so are the two overridable pauses. */
export const autonomousSourcingResumeV2Outcomes = Object.freeze([
  "resumed",
  "replayed",
  "not_paused",
  "not_overridable",
  "not_enabled",
  "state_conflict",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const);
export type AutonomousSourcingResumeV2Outcome =
  (typeof autonomousSourcingResumeV2Outcomes)[number];

/** The pause a Resume lifted. */
export const autonomousSourcingResumeLifted = Object.freeze([
  "member_paused",
  "queue_full",
  "low_approval",
] as const satisfies readonly AutonomousSourcingPauseReason[]);
export type AutonomousSourcingResumeLifted =
  (typeof autonomousSourcingResumeLifted)[number];

/** What the door of a Member's extra round answers. */
export const autonomousSourcingExtraRoundOutcomes = Object.freeze([
  "requested",
  "replayed",
  "not_held",
  "already_requested",
  "member_paused",
  "not_enabled",
  "state_conflict",
  "idempotency_conflict",
  "actor_forbidden",
  "invalid_request",
  "role_not_found",
] as const);
export type AutonomousSourcingExtraRoundOutcome =
  (typeof autonomousSourcingExtraRoundOutcomes)[number];

/** What the door that sets a Role's weekly approval target answers. */
export const autonomousSourcingWeeklyTargetOutcomes = Object.freeze([
  "updated",
  "unchanged",
  "conflict",
  "not_found",
  "invalid_request",
  "actor_forbidden",
] as const);
export type AutonomousSourcingWeeklyTargetOutcome =
  (typeof autonomousSourcingWeeklyTargetOutcomes)[number];

export const autonomousSourcingRoleSummaryOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
  "role_not_found",
  "invalid_request",
] as const);
export type AutonomousSourcingRoleSummaryOutcome =
  (typeof autonomousSourcingRoleSummaryOutcomes)[number];

export const autonomousSourcingWeekRuleOutcomes = Object.freeze([
  "loaded",
  "actor_forbidden",
] as const);
export type AutonomousSourcingWeekRuleOutcome =
  (typeof autonomousSourcingWeekRuleOutcomes)[number];

/**
 * What one visit of the persona sweep to one Role did. `ready` means every rule allows a round and
 * the caller may open one; the visit itself opens nothing.
 */
export const autonomousSourcingPersonaVisitOutcomes = Object.freeze([
  "ready",
  "paused",
  "waiting",
  "held",
  "not_enabled",
  "not_role_personas",
  "busy",
  "not_found",
] as const);
export type AutonomousSourcingPersonaVisitOutcome =
  (typeof autonomousSourcingPersonaVisitOutcomes)[number];

/** What the next-round door answers beyond the answers of the door that opens a persona round. */
export const autonomousSourcingNextPersonaCycleExtraOutcomes = Object.freeze([
  "held",
  "not_starting",
] as const);
export type AutonomousSourcingNextPersonaCycleExtraOutcome =
  (typeof autonomousSourcingNextPersonaCycleExtraOutcomes)[number];
