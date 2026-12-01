import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/move-read.vectors.json" with { type: "json" };
import {
  areAutonomousSourcingMoveFactorsValid,
  areAutonomousSourcingMoveFactsValid,
  autonomousSourcingHeadcountChangeBasisPoints,
  autonomousSourcingMoveBand,
  autonomousSourcingMoveBands,
  autonomousSourcingMoveDirections,
  autonomousSourcingMoveFactKinds,
  autonomousSourcingMoveFactsHaveSignal,
  autonomousSourcingMoveReadBeginOutcomes,
  autonomousSourcingMoveReadCapability,
  autonomousSourcingMoveReadCloseOutcomes,
  autonomousSourcingMoveReadInvalidReasons,
  autonomousSourcingMoveReadMaximumAttempts,
  autonomousSourcingMoveReadSettleKinds,
  autonomousSourcingMoveReadSettleOutcomes,
  autonomousSourcingMoveReadSignalOutcomes,
  autonomousSourcingMoveReadSkipReasons,
  autonomousSourcingMoveReadStageOutcomes,
  autonomousSourcingMoveReadStatuses,
  autonomousSourcingMoveReadWebOutcomes,
  autonomousSourcingMoveTenureFactKinds,
  buildAutonomousSourcingMoveFacts,
  checkAutonomousSourcingMoveFactors,
  estimateAutonomousSourcingVesting,
  type AutonomousSourcingMoveFactsInput,
} from "../src/index.js";

describe("autonomous sourcing move read catalogue", () => {
  it("pins the capability and every closed list", () => {
    expect(autonomousSourcingMoveReadCapability).toBe(
      "autonomous_sourcing_move_read",
    );
    expect([...autonomousSourcingMoveFactKinds]).toEqual([
      "employer_tenure_months",
      "role_tenure_months",
      "past_job_months",
      "vesting_estimate",
      "headcount_change",
      "months_since_funding",
      "company_event",
      "openness_score",
      "readiness_score",
      "readiness_factor",
      "typical_title_tenure_months",
    ]);
    expect([...autonomousSourcingMoveTenureFactKinds]).toEqual(
      autonomousSourcingMoveFactKinds.slice(0, 4),
    );
    expect([...autonomousSourcingMoveBands]).toEqual(["low", "medium", "high"]);
    expect([...autonomousSourcingMoveDirections]).toEqual([
      "more_likely",
      "less_likely",
    ]);
    expect([...autonomousSourcingMoveReadStatuses]).toEqual([
      "reading",
      "scored",
      "not_enough_data",
      "invalid",
      "skipped",
    ]);
    expect([...autonomousSourcingMoveReadInvalidReasons]).toEqual([
      "output_invalid",
      "no_valid_factor",
      "protected_attribute",
      "personal_data",
    ]);
    expect([...autonomousSourcingMoveReadSkipReasons]).toEqual([
      "cycle_cap_reached",
      "monthly_cap_reached",
      "provider_failed",
      "reader_unavailable",
      "prompt_unavailable",
      "role_inactive",
      "budget_exhausted",
      "interrupted",
    ]);
    expect(autonomousSourcingMoveReadMaximumAttempts).toBe(2);
  });

  it("pins the outcome of every door", () => {
    expect([...autonomousSourcingMoveReadStageOutcomes]).toEqual([
      "loaded",
      "disabled",
      "prompt_unavailable",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingMoveReadSignalOutcomes]).toEqual([
      "read",
      "untracked",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingMoveReadBeginOutcomes]).toEqual([
      "admitted",
      "not_enough_data",
      "already_read",
      "ineligible",
      "busy",
      "attempts_exhausted",
      "role_inactive",
      "prompt_unavailable",
      "disabled",
      "cycle_cap_reached",
      "monthly_cap_reached",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingMoveReadSettleOutcomes]).toEqual([
      "settled",
      "replayed",
      "stale",
      "invalid_request",
      "not_found",
    ]);
    expect([...autonomousSourcingMoveReadSettleKinds]).toEqual([
      "answered",
      "provider_failed",
      "reader_unavailable",
    ]);
    expect([...autonomousSourcingMoveReadCloseOutcomes]).toEqual([
      "closed",
      "replayed",
      "stale",
      "not_found",
      "invalid_request",
    ]);
    expect([...autonomousSourcingMoveReadWebOutcomes]).toEqual([
      "loaded",
      "actor_forbidden",
      "role_not_found",
      "invalid_request",
    ]);
  });

  it("freezes every list so no caller can widen it", () => {
    for (const list of [
      autonomousSourcingMoveFactKinds,
      autonomousSourcingMoveReadBeginOutcomes,
      autonomousSourcingMoveReadSkipReasons,
      autonomousSourcingMoveReadStatuses,
    ]) {
      expect(Object.isFrozen(list)).toBe(true);
    }
  });
});

describe("the vesting estimate", () => {
  it("is null for an unknown tenure and reads the cliff at 12 and full vesting at 48", () => {
    for (const vector of vectors.vesting) {
      expect(estimateAutonomousSourcingVesting(vector.months)).toBe(
        vector.stage,
      );
    }
    expect(estimateAutonomousSourcingVesting(Number.NaN)).toBeNull();
  });
});

describe("the band", () => {
  it("is computed from the score at the shared edges", () => {
    for (const vector of vectors.band) {
      expect(autonomousSourcingMoveBand(vector.score)).toBe(vector.band);
    }
  });
});

describe("the headcount change", () => {
  it("is whole basis points rounded down from a base of at least twenty", () => {
    for (const vector of vectors.headcountChange) {
      expect(
        autonomousSourcingHeadcountChangeBasisPoints(vector.now, vector.then),
      ).toBe(vector.basisPoints);
    }
    expect(autonomousSourcingHeadcountChangeBasisPoints(25, 19.5)).toBeNull();
  });
});

describe("the fact list", () => {
  it("builds the shared vectors, each valid and with the signal it announces", () => {
    for (const vector of vectors.facts) {
      const built = buildAutonomousSourcingMoveFacts(
        vector.input as AutonomousSourcingMoveFactsInput,
      );
      expect(built, vector.name).toEqual(vector.facts);
      expect(areAutonomousSourcingMoveFactsValid(built), vector.name).toBe(
        true,
      );
      expect(autonomousSourcingMoveFactsHaveSignal(built), vector.name).toBe(
        vector.hasSignal,
      );
    }
  });

  it("refuses every shared invalid list", () => {
    for (const vector of vectors.invalidFacts) {
      expect(
        areAutonomousSourcingMoveFactsValid(vector.facts),
        vector.name,
      ).toBe(false);
    }
  });

  it("labels the vesting fact as an estimate", () => {
    const built = buildAutonomousSourcingMoveFacts({
      asOf: "2026-11-30",
      company: null,
      employerTenureMonths: 20,
      pastJobMonths: [],
      roleTenureMonths: null,
      talent: null,
    });
    expect(built.find((fact) => fact.id === "v1")).toEqual({
      estimate: true,
      id: "v1",
      kind: "vesting_estimate",
      stage: "cliff_passed",
    });
  });

  it("freezes the list and every fact", () => {
    const built = buildAutonomousSourcingMoveFacts({
      asOf: "2026-11-30",
      company: null,
      employerTenureMonths: 20,
      pastJobMonths: [],
      roleTenureMonths: 5,
      talent: null,
    });
    expect(Object.isFrozen(built)).toBe(true);
    for (const fact of built) expect(Object.isFrozen(fact)).toBe(true);
  });

  it("is valid with every id the kinds allow and never holds more", () => {
    const built = buildAutonomousSourcingMoveFacts({
      asOf: "2026-11-30",
      company: {
        events: [1, 2, 3, 4, 5, 6].map((day) => ({
          event: "layoffs" as const,
          occurredOn: `2026-10-0${String(day)}`,
          strength: "low" as const,
        })),
        headcount: {
          latest: { headcount: 90, observedOn: "2026-11-29" },
          sixMonthsBefore: { headcount: 100, observedOn: "2026-05-29" },
          twelveMonthsBefore: { headcount: 100, observedOn: "2025-11-29" },
        },
        lastRound: { on: "2025-01-01", token: "seed" },
        openness: { score: 10, scoredOn: "2026-11-30" },
      },
      employerTenureMonths: 20,
      pastJobMonths: [1, 2, 3, 4],
      roleTenureMonths: 5,
      talent: {
        readinessFactors: [1, 2, 3, 4, 5, 6].map((weight) => ({
          code: `factor_${String(weight)}`,
          weight,
        })),
        readinessScore: 50,
        typicalTitleTenureMonths: 30,
      },
    });
    expect(built).toHaveLength(22);
    expect(areAutonomousSourcingMoveFactsValid(built)).toBe(true);
    expect(new Set(built.map((fact) => fact.id)).size).toBe(22);
  });

  it("leaves a future funding round and an unreadable date out", () => {
    const company = (on: string) => ({
      events: [],
      headcount: null,
      lastRound: { on, token: null },
      openness: null,
    });
    for (const on of ["2027-01-01", "not-a-date"]) {
      expect(
        buildAutonomousSourcingMoveFacts({
          asOf: "2026-11-30",
          company: company(on),
          employerTenureMonths: null,
          pastJobMonths: [],
          roleTenureMonths: null,
          talent: null,
        }),
      ).toEqual([]);
    }
  });

  it("caps months at the largest the database check allows and drops a negative tenure", () => {
    const built = buildAutonomousSourcingMoveFacts({
      asOf: "2026-11-30",
      company: null,
      employerTenureMonths: 5_000,
      pastJobMonths: [-3],
      roleTenureMonths: -1,
      talent: null,
    });
    expect(built.map((fact) => fact.id)).toEqual(["t1", "v1"]);
    expect(built[0]).toMatchObject({ months: 1_200 });
  });
});

describe("the factor check", () => {
  it("keeps what cites a supplied fact once and counts what it drops", () => {
    for (const vector of vectors.factors) {
      const checked = checkAutonomousSourcingMoveFactors(
        vector.factors,
        vector.facts,
      );
      expect(
        checked.kept.map((factor) => factor.factId),
        vector.name,
      ).toEqual(vector.keptIds);
      expect(checked.droppedCount, vector.name).toBe(vector.droppedCount);
    }
  });

  it("agrees with the stored-factor rule on every shared list", () => {
    for (const vector of vectors.factorLists) {
      expect(
        areAutonomousSourcingMoveFactorsValid(vector.factors, vector.facts),
        vector.name,
      ).toBe(vector.valid);
    }
  });
});
