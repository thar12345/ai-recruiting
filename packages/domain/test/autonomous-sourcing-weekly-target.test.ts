import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/weekly-target.vectors.json" with { type: "json" };
import {
  autonomousSourcingDisplayedPause,
  autonomousSourcingExtraRoundOutcomes,
  autonomousSourcingMemberPauseOutcomes,
  autonomousSourcingNextPersonaCycleExtraOutcomes,
  autonomousSourcingNextRoundHold,
  autonomousSourcingNextRoundHolds,
  autonomousSourcingNextRoundKinds,
  autonomousSourcingPauseReasons,
  autonomousSourcingPersonaVisitOutcomes,
  autonomousSourcingResumeLifted,
  autonomousSourcingResumeV2Outcomes,
  autonomousSourcingRoleSummaryOutcomes,
  autonomousSourcingWeekRuleOutcomes,
  autonomousSourcingWeekStartsOn,
  autonomousSourcingWeeklyTargetOutcomes,
  autonomousSourcingWeeklyTargetRange,
  nextAutonomousSourcingRound,
  type AutonomousSourcingNextRoundState,
  type AutonomousSourcingPauseReason,
} from "../src/index.js";

const nextRoundStates: readonly AutonomousSourcingNextRoundState[] = [
  "not_enabled",
  "paused",
  "starting",
  "waiting_for_cycle",
  "waiting_for_target_list_build",
  "waiting_for_sourcing_run",
  "waiting_for_decisions",
  "waiting_for_learning",
  "company_brain_missing",
  "client_stage_unknown",
  "seniority_band_missing",
];

function stateOf(value: string): AutonomousSourcingNextRoundState {
  const found = nextRoundStates.find((item) => item === value);
  if (found === undefined) throw new Error(`unknown state ${value}`);
  return found;
}

function reason(value: string | null): AutonomousSourcingPauseReason | null {
  if (value === null) return null;
  const found = autonomousSourcingPauseReasons.find((item) => item === value);
  if (found === undefined) throw new Error(`unknown reason ${value}`);
  return found;
}

describe("autonomous sourcing weekly approval target", () => {
  it("runs every week start vector", () => {
    expect(vectors.schemaVersion).toBe(1);
    expect(vectors.weekStart.length).toBeGreaterThanOrEqual(15);
    for (const vector of vectors.weekStart) {
      expect(
        autonomousSourcingWeekStartsOn(new Date(vector.at), vector.timeZone),
        vector.name,
      ).toBe(vector.expected);
    }
  });

  it("returns null for an invalid instant or zone", () => {
    expect(
      autonomousSourcingWeekStartsOn(new Date(Number.NaN), "UTC"),
    ).toBeNull();
    expect(
      autonomousSourcingWeekStartsOn(
        new Date("2026-11-25T12:00:00Z"),
        "Nowhere/Land",
      ),
    ).toBeNull();
  });

  it("runs every hold vector", () => {
    for (const vector of vectors.hold) {
      expect(
        autonomousSourcingNextRoundHold({
          approved: vector.approved,
          extraRoundOpen: vector.extraRoundOpen,
          memberPaused: vector.memberPaused,
          target: vector.target,
        }),
        vector.name,
      ).toBe(vector.expected);
    }
  });

  it("runs every displayed pause vector", () => {
    for (const vector of vectors.displayedPause) {
      expect(
        autonomousSourcingDisplayedPause(
          reason(vector.stored),
          vector.hold === null
            ? null
            : (autonomousSourcingNextRoundHolds.find(
                (hold) => hold === vector.hold,
              ) ?? null),
        ),
        vector.name,
      ).toBe(vector.expected);
    }
  });

  it("runs every next round vector and covers every kind", () => {
    for (const vector of vectors.nextRound) {
      expect(
        nextAutonomousSourcingRound({
          enabled: vector.enabled,
          pauseReason: reason(vector.pauseReason),
          state: stateOf(vector.state),
        }),
        vector.name,
      ).toBe(vector.expected);
    }
    expect(new Set(vectors.nextRound.map((vector) => vector.expected))).toEqual(
      new Set(autonomousSourcingNextRoundKinds),
    );
  });

  it("freezes the closed lists and the range", () => {
    expect([...autonomousSourcingNextRoundHolds]).toEqual([
      "member_paused",
      "weekly_target_met",
    ]);
    expect([...autonomousSourcingNextRoundKinds]).toEqual([
      "not_scheduled",
      "paused",
      "when_reviewed",
      "starting_shortly",
      "held_until_next_week",
    ]);
    expect([...autonomousSourcingWeeklyTargetRange]).toEqual([1, 50]);
    expect([...autonomousSourcingMemberPauseOutcomes]).toEqual([
      "paused",
      "replayed",
      "already_paused",
      "not_enabled",
      "state_conflict",
      "idempotency_conflict",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
    ]);
    expect([...autonomousSourcingResumeV2Outcomes]).toEqual([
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
    ]);
    expect([...autonomousSourcingResumeLifted]).toEqual([
      "member_paused",
      "queue_full",
      "low_approval",
    ]);
    expect([...autonomousSourcingExtraRoundOutcomes]).toEqual([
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
    ]);
    expect([...autonomousSourcingWeeklyTargetOutcomes]).toEqual([
      "updated",
      "unchanged",
      "conflict",
      "not_found",
      "invalid_request",
      "actor_forbidden",
    ]);
    expect([...autonomousSourcingRoleSummaryOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "role_not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingWeekRuleOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
    ]);
    expect([...autonomousSourcingPersonaVisitOutcomes]).toEqual([
      "ready",
      "paused",
      "waiting",
      "held",
      "not_enabled",
      "not_role_personas",
      "busy",
      "not_found",
    ]);
    expect([...autonomousSourcingNextPersonaCycleExtraOutcomes]).toEqual([
      "held",
      "not_starting",
    ]);
    for (const list of [
      autonomousSourcingNextRoundHolds,
      autonomousSourcingNextRoundKinds,
      autonomousSourcingMemberPauseOutcomes,
      autonomousSourcingResumeV2Outcomes,
      autonomousSourcingExtraRoundOutcomes,
      autonomousSourcingWeeklyTargetOutcomes,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });

  it("keeps both holds inside the stored reason vocabulary", () => {
    for (const hold of autonomousSourcingNextRoundHolds) {
      expect(autonomousSourcingPauseReasons).toContain(hold);
    }
  });
});
