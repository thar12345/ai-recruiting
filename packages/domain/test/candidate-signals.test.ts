import { describe, expect, it } from "vitest";

import {
  candidateQuadrant,
  candidateRoleTargetForTitle,
  candidateSignalCoverageBp,
  candidateSignalDayNumber,
  candidateSignalFlagKeys,
  candidateSignalPolicyV1,
  candidateSignalPolicyV1Content,
  canonicalStrategyJson,
  computeCandidateSignals,
  scoreCandidateReceptivity,
  type CandidateSignalFlags,
  type ComputeCandidateSignalsInput,
} from "../src/index.ts";

const asOf = "2026-09-11";
type DateValue = Readonly<{
  precision: "day" | "month" | "year";
  value: string;
}>;

const present = (sourceFieldId: string, value: unknown) => ({
  availability: "present" as const,
  sourceFieldId,
  truncation: null,
  value,
});
const absent = (sourceFieldId: string) => ({
  availability: "absent" as const,
  sourceFieldId,
  truncation: null,
  value: null,
});

function monthsBefore(months: number): DateValue {
  const total = 2026 * 12 + 8 - months;
  const year = Math.floor(total / 12);
  const month = String((total % 12) + 1).padStart(2, "0");
  return { precision: "day", value: `${year}-${month}-11` };
}

type JobInput = Readonly<{
  company?: string | null;
  companyId?: number | null;
  end?: DateValue | null;
  headcount?: number | null;
  start?: DateValue | null;
  status?: string | null;
  title?: string | null;
}>;

function job<S extends "current" | "past">(
  scope: S,
  ordinal: number,
  input: JobInput,
) {
  const prefix = `employment.${scope}.${ordinal}`;
  const field = (name: string, value: unknown) =>
    value === null || value === undefined
      ? absent(`${prefix}.${name}`)
      : present(`${prefix}.${name}`, value);
  return {
    companyHeadcount: field("company_headcount", input.headcount),
    companyName: field("company_name", input.company ?? "Synthetic Employer"),
    companyProviderId: field("company_provider_id", input.companyId),
    companyStatus:
      input.status === undefined ? null : field("company_status", input.status),
    endDate: present(`${prefix}.end_date`, input.end ?? null),
    ordinal,
    scope,
    startDate: field("start_date", input.start),
    title: field("title", input.title ?? "Software Engineer"),
  };
}

function input(
  overrides: Partial<ComputeCandidateSignalsInput> &
    Readonly<{
      complete?: boolean;
      current?: readonly ReturnType<typeof job<"current">>[];
      past?: readonly ReturnType<typeof job<"past">>[];
      updatedAt?: DateValue | null;
    }> = {},
): ComputeCandidateSignalsInput {
  const {
    complete = true,
    current = [],
    past = [],
    updatedAt,
    ...rest
  } = overrides;
  return {
    asOfDateUtc: asOf,
    companyEvents: null,
    employerFacts: null,
    retrievalFlags: { openToWork: null, recentlyChangedJobs: null },
    roleTarget: { track: "individual_contributor" },
    snapshot: {
      collectionEvidence: {
        currentEmployment: { truncated: !complete },
        pastEmployment: { truncated: !complete },
      },
      currentEmployment: current,
      pastEmployment: past,
      profileUpdatedAt:
        updatedAt === undefined
          ? null
          : updatedAt === null
            ? absent("basic_profile.profile_updated_at")
            : present("basic_profile.profile_updated_at", updatedAt),
      schemaVersion: 2,
    },
    ...rest,
  };
}

function flags(value: ComputeCandidateSignalsInput): CandidateSignalFlags {
  const result = computeCandidateSignals(value);
  if (!result.ok) throw new Error("expected computable signals");
  return result.value.flags;
}

function currentFor(months: number, extra: JobInput = {}) {
  return [job("current", 0, { start: monthsBefore(months), ...extra })];
}

describe("receptivity signal policy", () => {
  it("pins the content checksum shared with the database seed", async () => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        canonicalStrategyJson(candidateSignalPolicyV1Content),
      ),
    );
    expect(
      Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join(""),
    ).toBe(candidateSignalPolicyV1.checksum);
    expect(candidateSignalPolicyV1.id).toBe("candidate-signals-2026-09-11-v1");
    expect(Object.keys(candidateSignalPolicyV1Content.weights).sort()).toEqual(
      [...candidateSignalFlagKeys].sort(),
    );
  });
});

describe("computeCandidateSignals", () => {
  it.each([
    [11, "not_met", "met", "not_met"],
    [12, "met", "not_met", "not_met"],
    [18, "met", "not_met", "not_met"],
    [19, "not_met", "not_met", "not_met"],
    [45, "not_met", "not_met", "not_met"],
    [46, "not_met", "not_met", "met"],
  ] as const)(
    "at %i company months settles post-cliff %s, pre-cliff %s and fully vested %s",
    (months, postCliff, preCliff, fullyVested) => {
      const result = flags(input({ current: currentFor(months) }));
      expect(result.post_cliff_window).toBe(postCliff);
      expect(result.pre_cliff).toBe(preCliff);
      expect(result.fully_vested).toBe(fullyVested);
    },
  );

  it("marks a start under six months as recently started", () => {
    expect(flags(input({ current: currentFor(5) })).recently_started).toBe(
      "met",
    );
    expect(flags(input({ current: currentFor(6) })).recently_started).toBe(
      "not_met",
    );
  });

  it("leaves a boundary unknown when partial dates straddle it", () => {
    const monthPrecision = flags(
      input({
        current: [
          job("current", 0, {
            start: { precision: "month", value: "2025-09" },
          }),
        ],
      }),
    );
    expect(monthPrecision.post_cliff_window).toBe("unknown");
    expect(monthPrecision.pre_cliff).toBe("unknown");
    const yearPrecision = flags(
      input({
        current: [
          job("current", 0, { start: { precision: "year", value: "2024" } }),
        ],
      }),
    );
    expect(yearPrecision.post_cliff_window).toBe("not_met");
    expect(yearPrecision.fully_vested).toBe("not_met");
  });

  it("merges same-company roles separated by at most three months", () => {
    const merged = computeCandidateSignals(
      input({
        current: [
          job("current", 0, { company: "Acme", start: monthsBefore(12) }),
        ],
        past: [
          job("past", 0, {
            company: "Acme",
            end: { precision: "month", value: "2025-07" },
            start: monthsBefore(56),
          }),
        ],
      }),
    );
    expect(merged.ok && merged.value.measures).toEqual({
      company_tenure_months: { maximumMonths: 56, minimumMonths: 56 },
      current_role_tenure_months: { maximumMonths: 12, minimumMonths: 12 },
    });
    expect(merged.ok && merged.value.flags.fully_vested).toBe("met");
    const separated = flags(
      input({
        current: [
          job("current", 0, { company: "Acme", start: monthsBefore(12) }),
        ],
        past: [
          job("past", 0, {
            company: "Acme",
            end: { precision: "month", value: "2025-01" },
            start: monthsBefore(56),
          }),
        ],
      }),
    );
    expect(separated.fully_vested).toBe("not_met");
    expect(separated.post_cliff_window).toBe("met");
  });

  it("detects title stagnation from the current role only", () => {
    expect(flags(input({ current: currentFor(36) })).title_stagnation).toBe(
      "met",
    );
    expect(flags(input({ current: currentFor(35) })).title_stagnation).toBe(
      "not_met",
    );
  });

  it("derives between jobs and recently left from dates", () => {
    const left = (end: string) =>
      flags(
        input({
          past: [
            job("past", 0, {
              end: { precision: "day", value: end },
              start: { precision: "year", value: "2020" },
            }),
          ],
        }),
      );
    expect(left("2026-08-01").between_jobs).toBe("met");
    expect(left("2026-08-01").recently_left).toBe("met");
    expect(left("2026-06-13").recently_left).toBe("met");
    expect(left("2026-06-12").recently_left).toBe("not_met");
    expect(left("2026-06-12").post_cliff_window).toBe("not_met");
    expect(flags(input({ current: currentFor(20) })).between_jobs).toBe(
      "not_met",
    );
  });

  it("keeps unsettled inputs unknown instead of absent", () => {
    const truncated = computeCandidateSignals(input({ complete: false }));
    expect(truncated.ok).toBe(true);
    if (!truncated.ok) return;
    expect(Object.keys(truncated.value.flags).sort()).toEqual(
      [...candidateSignalFlagKeys].sort(),
    );
    expect(truncated.value.flags.between_jobs).toBe("unknown");
    expect(truncated.value.flags.recently_left).toBe("unknown");
    expect(truncated.value.flags.employer_acquired).toBe("unknown");
    expect(truncated.value.flags.employer_layoff_event).toBe("unknown");
    expect(truncated.value.flags.open_to_work_retrieved).toBe("unknown");
    expect(truncated.value.flags.profile_updated_within_30d).toBe("unknown");
    expect(truncated.value.measures).toEqual({
      company_tenure_months: null,
      current_role_tenure_months: null,
    });
  });

  it("falls back to the retrieval flag only when dates cannot settle recently left", () => {
    const withoutDates = input({
      complete: false,
      past: [job("past", 0, { start: { precision: "year", value: "2020" } })],
      retrievalFlags: { openToWork: true, recentlyChangedJobs: true },
    });
    expect(flags(withoutDates).recently_left).toBe("met");
    expect(flags(withoutDates).open_to_work_retrieved).toBe("met");
    expect(
      flags({
        ...withoutDates,
        retrievalFlags: { openToWork: false, recentlyChangedJobs: false },
      }),
    ).toMatchObject({
      open_to_work_retrieved: "not_met",
      recently_left: "not_met",
    });
  });

  it("reads company status, founder shutdowns and management drift", () => {
    expect(
      flags(input({ current: currentFor(20, { status: "deleted" }) }))
        .employer_status_deleted,
    ).toBe("met");
    expect(
      flags(input({ current: currentFor(20) })).employer_status_deleted,
    ).toBe("unknown");
    expect(
      flags(
        input({
          current: currentFor(20),
          past: [
            job("past", 0, {
              end: monthsBefore(21),
              start: monthsBefore(40),
              status: "deleted",
              title: "Co-Founder",
            }),
          ],
        }),
      ).founder_of_shutdown_company,
    ).toBe("met");
    const drift = input({
      current: currentFor(20, { title: "Engineering Manager" }),
      past: [
        job("past", 0, {
          end: monthsBefore(21),
          start: monthsBefore(40),
          title: "Software Engineer",
        }),
      ],
    });
    expect(flags(drift).management_drift).toBe("met");
    expect(
      flags({ ...drift, roleTarget: { track: "people_manager" } })
        .management_drift,
    ).toBe("not_met");
    expect(
      flags({ ...drift, roleTarget: { track: "unknown" } }).management_drift,
    ).toBe("unknown");
  });

  it("reads profile recency at thirty days", () => {
    expect(
      flags(input({ updatedAt: { precision: "day", value: "2026-08-12" } }))
        .profile_updated_within_30d,
    ).toBe("met");
    expect(
      flags(input({ updatedAt: { precision: "day", value: "2026-08-11" } }))
        .profile_updated_within_30d,
    ).toBe("not_met");
    expect(flags(input({ updatedAt: null })).profile_updated_within_30d).toBe(
      "unknown",
    );
  });

  it("reads employer facts only when they were requested", () => {
    const employer = currentFor(12, { companyId: 101, headcount: 5000 });
    const fact = {
      acquisitionStatus: "acquired",
      headcountGrowth6mBp: -1200,
      headcountTotal: 5000,
      lastFundraiseOn: "2024-01-01",
      providerCompanyId: 101,
    };
    expect(
      flags(input({ current: employer, employerFacts: [fact] })),
    ).toMatchObject({
      employer_acquired: "met",
      employer_headcount_decline_6m: "met",
      employer_next_round_trigger: "not_met",
      stale_funding: "met",
    });
    expect(
      flags(
        input({
          current: employer,
          employerFacts: [
            {
              ...fact,
              acquisitionStatus: "not_acquired",
              headcountGrowth6mBp: 300,
              lastFundraiseOn: "2026-06-01",
            },
          ],
        }),
      ),
    ).toMatchObject({
      employer_acquired: "not_met",
      employer_headcount_decline_6m: "not_met",
      employer_next_round_trigger: "met",
      stale_funding: "not_met",
    });
    expect(flags(input({ current: employer }))).toMatchObject({
      employer_acquired: "unknown",
      employer_headcount_decline_6m: "unknown",
      employer_next_round_trigger: "unknown",
      stale_funding: "unknown",
    });
  });

  it("combines full vesting with a large employer", () => {
    expect(
      flags(input({ current: currentFor(48, { headcount: 5000 }) }))
        .big_company_fully_vested,
    ).toBe("met");
    expect(
      flags(input({ current: currentFor(48, { headcount: 120 }) }))
        .big_company_fully_vested,
    ).toBe("not_met");
  });

  it("matches attributed layoffs by provider id or normalized name within a year", () => {
    const employer = currentFor(20, { company: "Synthetic  Layoff Co" });
    const event = {
      eventDate: "2026-08-01",
      kind: "layoff" as const,
      normalizedCompanyName: "synthetic layoff co",
      providerCompanyId: null,
    };
    expect(
      flags(input({ companyEvents: [event], current: employer }))
        .employer_layoff_event,
    ).toBe("met");
    expect(
      flags(
        input({
          companyEvents: [{ ...event, eventDate: "2025-08-01" }],
          current: employer,
        }),
      ).employer_layoff_event,
    ).toBe("not_met");
    expect(
      flags(input({ companyEvents: [], current: employer }))
        .employer_layoff_event,
    ).toBe("not_met");
  });

  it("refuses an invalid as-of date or snapshot", () => {
    expect(
      computeCandidateSignals(input({ asOfDateUtc: "2026-02-30" })),
    ).toEqual({
      error: { code: "candidate_signals_input_invalid", kind: "validation" },
      ok: false,
    });
  });

  it("produces integers only", () => {
    const result = computeCandidateSignals(
      input({
        current: currentFor(14, { companyId: 101, headcount: 1200 }),
        employerFacts: [
          {
            acquisitionStatus: null,
            headcountGrowth6mBp: -1000,
            headcountTotal: 1200,
            lastFundraiseOn: "2025-12-31",
            providerCompanyId: 101,
          },
        ],
        updatedAt: { precision: "month", value: "2026-08" },
      }),
    );
    const numbers: unknown[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === "number") numbers.push(value);
      else if (value !== null && typeof value === "object")
        Object.values(value).forEach(collect);
    };
    collect(result);
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.every((value) => Number.isSafeInteger(value))).toBe(true);
  });
});

describe("receptivity arithmetic", () => {
  const allFlags = (outcome: "met" | "not_met" | "unknown") =>
    Object.fromEntries(
      candidateSignalFlagKeys.map((key) => [key, outcome]),
    ) as CandidateSignalFlags;

  it("rounds coverage half up in basis points", () => {
    expect(candidateSignalCoverageBp(allFlags("unknown"))).toBe(0);
    expect(candidateSignalCoverageBp(allFlags("not_met"))).toBe(10_000);
    expect(
      candidateSignalCoverageBp({
        ...allFlags("unknown"),
        between_jobs: "met",
      }),
    ).toBe(556);
  });

  it("adds met weights to the baseline and clamps", () => {
    const policy = candidateSignalPolicyV1Content;
    expect(
      scoreCandidateReceptivity(
        {
          flags: {
            ...allFlags("not_met"),
            between_jobs: "met",
            recently_left: "met",
          },
        },
        policy,
      ),
    ).toBe(65);
    expect(scoreCandidateReceptivity({ flags: allFlags("met") }, policy)).toBe(
      100,
    );
    expect(
      scoreCandidateReceptivity(
        {
          flags: {
            ...allFlags("unknown"),
            management_drift: "met",
            pre_cliff: "met",
            recently_started: "met",
          },
        },
        policy,
      ),
    ).toBe(0);
  });

  it("groups fit and receptivity into quadrants", () => {
    const policy = candidateSignalPolicyV1Content;
    expect(candidateQuadrant({ receptivityScore: 65, tier: 1 }, policy)).toBe(
      "strong_fit_likely_to_move",
    );
    expect(candidateQuadrant({ receptivityScore: 49, tier: 2 }, policy)).toBe(
      "strong_fit_less_likely",
    );
    expect(candidateQuadrant({ receptivityScore: 50, tier: 3 }, policy)).toBe(
      "weaker_fit_likely_to_move",
    );
    expect(candidateQuadrant({ receptivityScore: 10, tier: 3 }, policy)).toBe(
      "weaker_fit_less_likely",
    );
    expect(candidateQuadrant({ receptivityScore: null, tier: 1 }, policy)).toBe(
      "unscored",
    );
  });

  it("counts calendar days with integer arithmetic", () => {
    const day = (year: number, month: number, dayOfMonth: number) =>
      candidateSignalDayNumber({ day: dayOfMonth, month, year });
    expect(day(2024, 3, 1) - day(2024, 2, 28)).toBe(2);
    expect(day(2026, 1, 1) - day(2025, 12, 31)).toBe(1);
    expect(day(2026, 9, 11) - day(2026, 6, 13)).toBe(90);
  });

  it("infers the recruited track from the Role title", () => {
    expect(candidateRoleTargetForTitle("Senior Software Engineer")).toEqual({
      track: "individual_contributor",
    });
    expect(candidateRoleTargetForTitle("Engineering Manager")).toEqual({
      track: "people_manager",
    });
    expect(candidateRoleTargetForTitle(" ")).toEqual({ track: "unknown" });
  });
});
