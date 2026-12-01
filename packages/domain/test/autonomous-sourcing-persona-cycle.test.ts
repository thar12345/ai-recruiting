import { describe, expect, it } from "vitest";

import {
  autonomousSourcingCyclePanelOutcomes,
  autonomousSourcingPersonaCycleClaimOutcomes,
  autonomousSourcingPersonaCycleCountKeys,
  autonomousSourcingPersonaCycleDeadLetterOutcomes,
  autonomousSourcingPersonaCycleFinalizeOutcomes,
  autonomousSourcingPersonaCycleJobType,
  autonomousSourcingPersonaCycleMoveOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaCycleStages,
  autonomousSourcingPersonaCycleWriterOutcomes,
  autonomousSourcingPersonaCycleWriterStates,
} from "../src/index.js";

const lists = {
  autonomousSourcingCyclePanelOutcomes,
  autonomousSourcingPersonaCycleClaimOutcomes,
  autonomousSourcingPersonaCycleCountKeys,
  autonomousSourcingPersonaCycleDeadLetterOutcomes,
  autonomousSourcingPersonaCycleFinalizeOutcomes,
  autonomousSourcingPersonaCycleMoveOutcomes,
  autonomousSourcingPersonaCycleOpenOutcomes,
  autonomousSourcingPersonaCycleStages,
  autonomousSourcingPersonaCycleWriterOutcomes,
  autonomousSourcingPersonaCycleWriterStates,
};

describe("autonomous sourcing persona round", () => {
  it("names the job type after the function that runs the round", () => {
    expect(autonomousSourcingPersonaCycleJobType).toBe(
      "run-autonomous-sourcing-persona-cycle-v1",
    );
  });

  it("pins the closed lists of the round's doors", () => {
    expect([...autonomousSourcingPersonaCycleOpenOutcomes]).toEqual([
      "opened",
      "replayed",
      "idempotency_conflict",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
      "brief_stale",
      "not_enabled",
      "paused",
      "role_inactive",
      "role_brain_not_approved",
      "company_brain_missing",
      "client_stage_unknown",
      "seniority_band_missing",
      "cycle_active",
      "sourcing_search_active",
      "monthly_cap_reached",
      "no_target_companies",
    ]);
    expect([...autonomousSourcingPersonaCycleClaimOutcomes]).toEqual([
      "claimed",
      "busy",
      "stale",
      "not_found",
    ]);
    expect([...autonomousSourcingPersonaCycleStages]).toEqual([
      "searching",
      "judging",
    ]);
    expect([...autonomousSourcingPersonaCycleMoveOutcomes]).toEqual([
      "moved",
      "unchanged",
      "not_planned",
      "invalid_state",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingPersonaCycleFinalizeOutcomes]).toEqual([
      "completed",
      "replayed",
      "invalid_state",
      "stale",
      "invalid_request",
    ]);
    expect([...autonomousSourcingPersonaCycleDeadLetterOutcomes]).toEqual([
      "dead_lettered",
      "replayed",
      "busy",
      "not_found",
    ]);
    expect([...autonomousSourcingCyclePanelOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "role_not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingPersonaCycleWriterStates]).toEqual([
      "none",
      "writing",
      "completed",
      "failed",
    ]);
    expect([...autonomousSourcingPersonaCycleWriterOutcomes]).toEqual([
      "loaded",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingPersonaCycleCountKeys]).toEqual([
      "personasUsed",
      "searchesPlanned",
      "searchesSent",
      "searchesNotSent",
      "searchesSkipped",
      "profilesFound",
      "dropped",
      "stored",
      "personaRun",
    ]);
  });

  it("freezes every list and repeats no member", () => {
    for (const list of Object.values(lists)) {
      expect(Object.isFrozen(list)).toBe(true);
      expect(new Set(list).size).toBe(list.length);
    }
  });
});
