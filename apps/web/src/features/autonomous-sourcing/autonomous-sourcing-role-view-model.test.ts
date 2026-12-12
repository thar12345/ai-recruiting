import { describe, expect, it } from "vitest";

import type {
  AutonomousSourcingCycleSummary,
  AutonomousSourcingRoleView,
  AutonomousSourcingTargetCompanyView,
} from "@provena/application";

import {
  applicationAdvanceView,
  advanceView,
} from "./autonomous-sourcing-advance-test-fixtures";
import {
  microUsdToUsd,
  toAutonomousSourcingAdvanceView,
  toAutonomousSourcingRoleView,
} from "./autonomous-sourcing-role-view-model";

const target = (
  overrides: Partial<AutonomousSourcingTargetCompanyView>,
): AutonomousSourcingTargetCompanyView => ({
  domain: null,
  lookupCostMicroUsd: null,
  name: "Stripe",
  sourceText: "Stripe, payments",
  status: "pending_lookup",
  statusReason: null,
  targetCompanyId: "00000000-0000-4000-8000-000000000501",
  ...overrides,
});
const cycle = (
  overrides: Partial<AutonomousSourcingCycleSummary>,
): AutonomousSourcingCycleSummary => ({
  completedAt: null,
  costMicroUsd: 13_800,
  cycleId: "00000000-0000-4000-8000-000000000301",
  cycleNumber: 2,
  failureReason: null,
  roleBrainVersionId: "00000000-0000-4000-8000-000000000302",
  startedAt: null,
  status: "planning",
  stopReason: null,
  trigger: "manual",
  ...overrides,
});
const view = (
  overrides: Partial<AutonomousSourcingRoleView> = {},
): AutonomousSourcingRoleView => ({
  cycle: null,
  role: {
    companyId: "00000000-0000-4000-8000-000000000401",
    companyName: "Alpha Co",
    enabled: true,
    pauseReason: null,
    roleId: "00000000-0000-4000-8000-000000000201",
    roleTitle: "Staff Engineer",
    startBlocker: "cycle_active",
  },
  spend: {
    cycleCapMicroUsd: 75_000_000,
    monthSpendMicroUsd: 13_800,
    monthlyCapMicroUsd: 500_000_000,
    policyVersionId: "00000000-0000-4000-8000-000000000303",
  },
  targets: [],
  targetsTruncated: false,
  ...overrides,
});

describe("microUsdToUsd", () => {
  it("converts millionths of a dollar to dollars", () => {
    expect(microUsdToUsd(7_000)).toBe(0.007);
    expect(microUsdToUsd(75_000_000)).toBe(75);
  });
});

describe("toAutonomousSourcingRoleView", () => {
  it("carries the Role, what the engine is doing and the spend in dollars", () => {
    expect(
      toAutonomousSourcingRoleView(
        view(),
        applicationAdvanceView(),
        "per_company",
      ),
    ).toEqual({
      advance: advanceView(),
      companyName: "Alpha Co",
      cycle: null,
      enabled: true,
      personaMode: "per_company",
      roleId: "00000000-0000-4000-8000-000000000201",
      roleTitle: "Staff Engineer",
      spend: { monthUsd: 0.0138, monthlyCapUsd: 500 },
    });
  });

  it("carries the persona mode the Role runs in", () => {
    for (const personaMode of ["per_company", "role_personas"] as const) {
      expect(
        toAutonomousSourcingRoleView(
          view(),
          applicationAdvanceView(),
          personaMode,
        ).personaMode,
      ).toBe(personaMode);
    }
  });

  it.each([
    ["queued", "queued", true],
    ["planning", "planning", true],
    ["searching", "searching", true],
    ["judging", "judging", true],
    ["reviewing", "working", true],
    ["completed", "completed", false],
    ["failed", "failed", false],
  ] as const)(
    "reads a %s cycle as %s, active %s",
    (status, stateKey, active) => {
      const projected = toAutonomousSourcingRoleView(
        view({
          cycle: cycle({
            completedAt:
              status === "completed" || status === "failed"
                ? new Date("2026-11-19T17:00:00Z")
                : null,
            status,
          }),
        }),
        applicationAdvanceView(),
        "per_company",
      );
      expect(projected.cycle).toEqual({
        active,
        costUsd: 0.0138,
        cycleNumber: 2,
        stateKey,
        stopReason: null,
      });
    },
  );

  it("keeps the stop reason of a finished cycle", () => {
    const projected = toAutonomousSourcingRoleView(
      view({
        cycle: cycle({
          completedAt: new Date("2026-11-19T17:00:00Z"),
          status: "completed",
          stopReason: "monthly_cap_reached",
        }),
      }),
      applicationAdvanceView(),
      "per_company",
    );
    expect(projected.cycle?.stopReason).toBe("monthly_cap_reached");
  });

  it("leaves the company list to its own page, whatever the Role read holds", () => {
    const projected = toAutonomousSourcingRoleView(
      view({
        targets: [
          target({ name: "Stripe", status: "queued" }),
          target({
            sourceText: "Quill Data",
            status: "not_found",
            statusReason: "no_match",
            targetCompanyId: "00000000-0000-4000-8000-000000000512",
          }),
        ],
        targetsTruncated: true,
      }),
      applicationAdvanceView(),
      "per_company",
    );

    expect(projected).not.toHaveProperty("companies");
    expect(JSON.stringify(projected)).not.toContain("Quill Data");
  });

  it("returns a frozen view with no cost per company", () => {
    const projected = toAutonomousSourcingRoleView(
      view({ targets: [target({ lookupCostMicroUsd: 7_000 })] }),
      applicationAdvanceView(),
      "per_company",
    );
    expect(Object.isFrozen(projected)).toBe(true);
    expect(JSON.stringify(projected)).not.toContain("7000");
  });
});

describe("toAutonomousSourcingAdvanceView", () => {
  it("carries the pause, the queue and what Run next cycle now says, with the date as a string", () => {
    expect(
      toAutonomousSourcingAdvanceView(
        applicationAdvanceView({
          decisionsSinceCycle: 7,
          latestCycle: {
            cycleNumber: 3,
            decided: 79,
            requiredPercent: 80,
            waiting: 21,
          },
          lockVersion: 4,
          overridable: true,
          pauseReason: "queue_full",
          pausedAt: new Date("2026-11-22T06:00:00.000Z"),
          runNowBlocker: "paused",
          state: "paused",
          undecidedTotal: 151,
        }),
      ),
    ).toEqual({
      decisionBatchMin: 10,
      decisionsSinceCycle: 7,
      latestCycle: {
        cycleNumber: 3,
        decided: 79,
        requiredPercent: 80,
        shown: 100,
      },
      lockVersion: 4,
      monthResetsAt: "2026-12-01T00:00:00.000Z",
      overridable: true,
      pauseReason: "queue_full",
      queueLimit: 150,
      runNowBlocker: "paused",
      state: "paused",
      undecidedTotal: 151,
      weekResetsAt: "2026-12-07T06:00:00.000Z",
      weekTimeZone: "America/Chicago",
    });
  });

  it("carries the week's reset as a string and the zone it is counted in, for a hold that has no stored reason", () => {
    const projected = toAutonomousSourcingAdvanceView(
      applicationAdvanceView({
        overridable: false,
        pauseReason: "weekly_target_met",
        pausedAt: new Date("2026-12-01T15:00:00.000Z"),
        runNowBlocker: "paused",
        state: "paused",
        weekResetsAt: new Date("2026-12-07T00:00:00.000Z"),
        weekTimeZone: "UTC",
      }),
    );
    expect(projected).toMatchObject({
      overridable: false,
      pauseReason: "weekly_target_met",
      weekResetsAt: "2026-12-07T00:00:00.000Z",
      weekTimeZone: "UTC",
    });
    expect(JSON.parse(JSON.stringify(projected))).toEqual(projected);
  });

  it("keeps no newest cycle as none, and leaves out when the pause began", () => {
    const projected = toAutonomousSourcingAdvanceView(
      applicationAdvanceView({
        pausedAt: new Date("2026-11-22T06:00:00.000Z"),
      }),
    );
    expect(projected.latestCycle).toBeNull();
    expect(projected).not.toHaveProperty("pausedAt");
    expect(projected).not.toHaveProperty("enabled");
  });

  it("returns a frozen view that survives being serialised", () => {
    const projected = toAutonomousSourcingAdvanceView(
      applicationAdvanceView({
        latestCycle: {
          cycleNumber: 1,
          decided: 1,
          requiredPercent: 80,
          waiting: 0,
        },
      }),
    );
    expect(Object.isFrozen(projected)).toBe(true);
    expect(Object.isFrozen(projected.latestCycle)).toBe(true);
    expect(JSON.parse(JSON.stringify(projected))).toEqual(projected);
  });
});
