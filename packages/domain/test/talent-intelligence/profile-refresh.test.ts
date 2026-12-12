import { describe, expect, it } from "vitest";

import vectors from "../../src/talent-intelligence/profile-refresh.vectors.json" with { type: "json" };
import {
  detectPersonProfileMove,
  isPersonProfileStale,
  personProfileMovedMonthIsInRange,
  personProfileRefreshAnswers,
  personProfileRefreshErrorCodes,
  personProfileRefreshNextEligibleAt,
  personProfileRefreshOutcomes,
  personProfileRefreshRequestedFor,
  personProfileRefreshSettingsFromPolicy,
  personProfileRefreshStatuses,
  talentIntelligencePolicyDefaults,
  type CareerHistoryInput,
  type CareerHistoryJob,
  type PersonProfileRefreshSettings,
} from "../../src/index.js";

const settings: PersonProfileRefreshSettings =
  personProfileRefreshSettingsFromPolicy(talentIntelligencePolicyDefaults);
const day = 86_400_000;
const asOf = "2026-11-01";

describe("profile refresh settings", () => {
  it("reads the five policy settings and refuses a missing or non-integer one", () => {
    expect(settings).toEqual({
      staleAfterDays: 120,
      minIntervalDays: 30,
      notFoundRetryDays: 90,
      reserveMicroUsd: 600_000,
      dailyLimitMicroUsd: 10_000_000,
    });
    expect(Object.isFrozen(settings)).toBe(true);
    const missing: Record<string, unknown> = {
      ...talentIntelligencePolicyDefaults,
    };
    delete missing.profile_refresh_min_interval_days;
    expect(() => personProfileRefreshSettingsFromPolicy(missing)).toThrow(
      "profile_refresh_min_interval_days",
    );
    expect(() =>
      personProfileRefreshSettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        profile_refresh_reserve_micro_usd: 600_000.5,
      }),
    ).toThrow("profile_refresh_reserve_micro_usd");
    expect(() =>
      personProfileRefreshSettingsFromPolicy({
        ...talentIntelligencePolicyDefaults,
        profile_refresh_stale_after_days: "120",
      }),
    ).toThrow("profile_refresh_stale_after_days");
  });
});

describe("the vocabularies", () => {
  it("name who asks, where a refresh stands and what it found", () => {
    expect(personProfileRefreshRequestedFor).toEqual([
      "member",
      "pool_match",
      "ready_pool",
    ]);
    expect(personProfileRefreshStatuses).toEqual([
      "pending",
      "dispatching",
      "completed",
      "failed",
      "ambiguous",
      "interrupted",
      "not_sent",
    ]);
    expect(personProfileRefreshOutcomes).toEqual([
      "changed",
      "unchanged",
      "moved",
      "not_found",
    ]);
    expect(personProfileRefreshAnswers).toEqual([
      "matched",
      "not_found",
      "redacted",
      "failed",
      "ambiguous",
      "refused",
    ]);
    expect(personProfileRefreshErrorCodes.at(-1)).toBe("payload_refused");
  });
});

describe("personProfileRefreshNextEligibleAt", () => {
  type Vector = {
    name: string;
    freshAt: string | null;
    lastFailedDispatchAt: string | null;
    lastNotFoundAt: string | null;
    minIntervalDays: number;
    notFoundRetryDays: number;
    expected: string | null;
  };
  const at = (value: string | null) =>
    value === null ? null : new Date(value);

  it("has the cases the SQL function is held to", () => {
    expect(vectors.nextEligibleAt.length).toBeGreaterThanOrEqual(12);
  });

  for (const vector of vectors.nextEligibleAt as Vector[]) {
    it(vector.name, () => {
      const answer = personProfileRefreshNextEligibleAt(
        {
          freshAt: at(vector.freshAt),
          lastFailedDispatchAt: at(vector.lastFailedDispatchAt),
          lastNotFoundAt: at(vector.lastNotFoundAt),
        },
        {
          minIntervalDays: vector.minIntervalDays,
          notFoundRetryDays: vector.notFoundRetryDays,
        },
      );
      expect(answer?.toISOString() ?? null).toBe(vector.expected);
    });
  }
});

describe("personProfileMovedMonthIsInRange", () => {
  type MonthVector = {
    name: string;
    month: string;
    now: string;
    valid: boolean;
  };

  it("has the cases the SQL function is held to", () => {
    expect(vectors.movedMonth.length).toBeGreaterThanOrEqual(15);
    expect(vectors.movedMonth.some((vector) => vector.valid)).toBe(true);
    expect(vectors.movedMonth.some((vector) => !vector.valid)).toBe(true);
  });

  for (const vector of vectors.movedMonth as MonthVector[]) {
    it(vector.name, () => {
      expect(
        personProfileMovedMonthIsInRange(vector.month, new Date(vector.now)),
      ).toBe(vector.valid);
    });
  }
});

describe("isPersonProfileStale", () => {
  const now = new Date("2026-11-30T12:00:00Z");

  it("is stale from the day the profile is as old as the setting says", () => {
    expect(
      isPersonProfileStale(new Date(now.getTime() - 120 * day), now, settings),
    ).toBe(true);
    expect(
      isPersonProfileStale(
        new Date(now.getTime() - 120 * day + 1),
        now,
        settings,
      ),
    ).toBe(false);
    expect(
      isPersonProfileStale(new Date(now.getTime() - 400 * day), now, settings),
    ).toBe(true);
  });

  it("follows the setting and treats a person with no profile date as not stale", () => {
    const month = { staleAfterDays: 30 };
    expect(
      isPersonProfileStale(new Date(now.getTime() - 31 * day), now, month),
    ).toBe(true);
    expect(
      isPersonProfileStale(new Date(now.getTime() - 29 * day), now, month),
    ).toBe(false);
    expect(isPersonProfileStale(null, now, settings)).toBe(false);
  });
});

function job(overrides: Partial<CareerHistoryJob> = {}): CareerHistoryJob {
  return {
    employerDomain: null,
    employerName: "Acme",
    endDate: null,
    providerCompanyId: "1",
    source: "current",
    sourceIndex: 0,
    startDate: null,
    title: "Software Engineer",
    ...overrides,
  };
}

function history(
  jobs: readonly CareerHistoryJob[],
  overrides: Partial<CareerHistoryInput> = {},
): CareerHistoryInput {
  return {
    jobs,
    provider: "crust",
    schemaVersion: 4,
    truncated: false,
    ...overrides,
  };
}

const month = (value: string) => ({ precision: "month", value }) as const;
const yearOnly = (value: string) => ({ precision: "year", value }) as const;

describe("detectPersonProfileMove", () => {
  const before = history([
    job({
      employerName: "Acme",
      providerCompanyId: "1",
      startDate: month("2022-03"),
    }),
  ]);

  it("is not a move when the same Crustdata id carries another name", () => {
    const after = history([
      job({
        employerName: "Acme Holdings",
        providerCompanyId: "1",
        startDate: month("2022-03"),
        title: "Staff Engineer",
      }),
    ]);
    expect(detectPersonProfileMove(before, after, asOf)).toEqual({
      kind: "not_moved",
      reason: "same_employer",
    });
  });

  it("is not a move when another id carries the same domain", () => {
    const withDomain = history([
      job({
        employerDomain: "acme.com",
        providerCompanyId: "1",
        startDate: month("2022-03"),
      }),
    ]);
    const after = history([
      job({
        employerDomain: "acme.com",
        employerName: "Acme Group",
        providerCompanyId: "2",
        startDate: month("2022-03"),
      }),
    ]);
    expect(detectPersonProfileMove(withDomain, after, asOf)).toEqual({
      kind: "not_moved",
      reason: "same_employer",
    });
  });

  it("is not a move when an Exa history and a Crustdata history name the employer alike in another case", () => {
    const exa = history(
      [
        job({
          employerName: "  ACME   Corp ",
          providerCompanyId: "exa-company-1",
          startDate: month("2022-03"),
        }),
      ],
      { provider: "exa", schemaVersion: 5 },
    );
    const after = history([
      job({
        employerName: "acme corp",
        providerCompanyId: "1",
        startDate: month("2022-03"),
      }),
    ]);
    expect(detectPersonProfileMove(exa, after, asOf)).toEqual({
      kind: "not_moved",
      reason: "same_employer",
    });
  });

  it("does not match one provider's id against another's", () => {
    const exa = history(
      [job({ employerName: "Initech", providerCompanyId: "1" })],
      { provider: "exa", schemaVersion: 5 },
    );
    const after = history([
      job({
        employerName: "Globex",
        providerCompanyId: "1",
        startDate: month("2026-08"),
      }),
    ]);
    expect(detectPersonProfileMove(exa, after, asOf).kind).toBe("moved");
  });

  it("is a move to a different employer, with the month when the profile gives one", () => {
    const after = history([
      job({
        employerName: "Globex",
        employerDomain: "globex.com",
        providerCompanyId: "2",
        startDate: month("2026-08"),
        title: "Principal Engineer",
      }),
      job({
        employerName: "Acme",
        endDate: month("2026-07"),
        providerCompanyId: "1",
        source: "past",
        sourceIndex: 0,
        startDate: month("2022-03"),
      }),
    ]);
    const answer = detectPersonProfileMove(before, after, asOf);
    expect(answer).toEqual({
      kind: "moved",
      from: {
        name: "Acme",
        provider: "crust",
        providerCompanyId: "1",
        domain: null,
      },
      to: {
        name: "Globex",
        provider: "crust",
        providerCompanyId: "2",
        domain: "globex.com",
      },
      movedMonth: "2026-08-01",
    });
  });

  it("keeps the move and drops a month the database would refuse", () => {
    for (const startDate of [
      month("2027-01"),
      month("2031-01"),
      month("1850-05"),
    ]) {
      const after = history([
        job({
          employerName: "Globex",
          providerCompanyId: "2",
          startDate,
        }),
      ]);
      const answer = detectPersonProfileMove(before, after, asOf);
      expect(answer.kind).toBe("moved");
      expect(answer.kind === "moved" ? answer.movedMonth : "x").toBeNull();
    }
  });

  it("keeps the month of the next month, the last one the database accepts", () => {
    const after = history([
      job({
        employerName: "Globex",
        providerCompanyId: "2",
        startDate: month("2026-12"),
      }),
    ]);
    const kept = detectPersonProfileMove(before, after, "2026-11-01");
    expect(kept.kind === "moved" ? kept.movedMonth : "x").toBe("2026-12-01");
    const early = detectPersonProfileMove(before, after, "2026-10-01");
    expect(early.kind === "moved" ? early.movedMonth : "x").toBeNull();
  });

  it("leaves the month empty when the new job is dated to the year only", () => {
    const after = history([
      job({
        employerName: "Globex",
        providerCompanyId: "2",
        startDate: yearOnly("2026"),
      }),
    ]);
    const answer = detectPersonProfileMove(before, after, asOf);
    expect(answer.kind).toBe("moved");
    expect(answer.kind === "moved" ? answer.movedMonth : "x").toBeNull();
  });

  it("leaves the month empty when the new job has no start date", () => {
    const after = history([
      job({ employerName: "Globex", providerCompanyId: "2" }),
    ]);
    const answer = detectPersonProfileMove(before, after, asOf);
    expect(answer.kind === "moved" ? answer.movedMonth : "x").toBeNull();
  });

  it("is not a move while the previous employer is still among the current jobs", () => {
    const after = history([
      job({
        employerName: "Globex",
        providerCompanyId: "2",
        startDate: month("2026-08"),
      }),
      job({
        employerName: "Acme",
        providerCompanyId: "1",
        sourceIndex: 1,
        startDate: month("2022-03"),
      }),
    ]);
    expect(detectPersonProfileMove(before, after, asOf)).toEqual({
      kind: "not_moved",
      reason: "same_employer",
    });
  });

  it("is not a move when either side has no current job", () => {
    const left = history([
      job({
        endDate: month("2026-07"),
        source: "past",
        startDate: month("2022-03"),
      }),
    ]);
    const next = history([
      job({
        employerName: "Globex",
        providerCompanyId: "2",
        startDate: month("2026-08"),
      }),
    ]);
    expect(detectPersonProfileMove(left, next, asOf)).toEqual({
      kind: "not_moved",
      reason: "current_employer_unknown",
    });
    expect(detectPersonProfileMove(before, left, asOf)).toEqual({
      kind: "not_moved",
      reason: "current_employer_unknown",
    });
    expect(detectPersonProfileMove(left, left, asOf)).toEqual({
      kind: "not_moved",
      reason: "current_employer_unknown",
    });
  });

  it("is not a move when the new current job names no employer at all", () => {
    const after = history([
      job({ employerName: null, providerCompanyId: null }),
    ]);
    expect(detectPersonProfileMove(before, after, asOf)).toEqual({
      kind: "not_moved",
      reason: "current_employer_unknown",
    });
  });

  it("is not a move when there is no previous history", () => {
    expect(detectPersonProfileMove(null, before, asOf)).toEqual({
      kind: "not_moved",
      reason: "no_previous_history",
    });
  });

  it("returns frozen answers", () => {
    const after = history([
      job({
        employerName: "Globex",
        providerCompanyId: "2",
        startDate: month("2026-08"),
      }),
    ]);
    const moved = detectPersonProfileMove(before, after, asOf);
    expect(Object.isFrozen(moved)).toBe(true);
    if (moved.kind !== "moved") throw new Error("expected a move");
    expect(Object.isFrozen(moved.from)).toBe(true);
    expect(Object.isFrozen(moved.to)).toBe(true);
    expect(Object.isFrozen(detectPersonProfileMove(null, before, asOf))).toBe(
      true,
    );
  });
});
