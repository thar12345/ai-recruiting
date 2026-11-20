import { describe, expect, it } from "vitest";

import type {
  AutonomousSourcingCycleSummary,
  AutonomousSourcingRoleView,
  AutonomousSourcingTargetCompanyView,
} from "@provena/application";

import {
  microUsdToUsd,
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
  it("carries the Role, the blocker and the spend in dollars", () => {
    expect(toAutonomousSourcingRoleView(view())).toEqual({
      companies: {
        identified: [],
        pending: [],
        truncated: false,
        unidentified: [],
      },
      companyName: "Alpha Co",
      cycle: null,
      enabled: true,
      roleId: "00000000-0000-4000-8000-000000000201",
      roleTitle: "Staff Engineer",
      spend: { monthUsd: 0.0138, monthlyCapUsd: 500 },
      startBlocker: "cycle_active",
    });
  });

  it.each([
    ["queued", "queued", true],
    ["planning", "planning", true],
    ["searching", "searching", true],
    ["judging", "working", true],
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
    );
    expect(projected.cycle?.stopReason).toBe("monthly_cap_reached");
  });

  it("groups companies into identified, not identified and waiting, in order", () => {
    const projected = toAutonomousSourcingRoleView(
      view({
        targets: [
          target({
            domain: "stripe.com",
            name: "Stripe",
            status: "queued",
            targetCompanyId: "00000000-0000-4000-8000-000000000511",
          }),
          target({
            sourceText: "Quill Data",
            status: "not_found",
            statusReason: "no_match",
            targetCompanyId: "00000000-0000-4000-8000-000000000512",
          }),
          target({
            sourceText: "Twin Co",
            status: "dropped",
            statusReason: "duplicate_company",
            targetCompanyId: "00000000-0000-4000-8000-000000000513",
          }),
          target({
            sourceText: "Next Co",
            targetCompanyId: "00000000-0000-4000-8000-000000000514",
          }),
          target({
            name: "Adyen",
            sourceText: "Adyen",
            status: "exhausted",
            targetCompanyId: "00000000-0000-4000-8000-000000000515",
          }),
        ],
        targetsTruncated: true,
      }),
    );

    expect(projected.companies).toEqual({
      identified: [
        {
          domain: "stripe.com",
          name: "Stripe",
          sourceText: "Stripe, payments",
          targetCompanyId: "00000000-0000-4000-8000-000000000511",
        },
        {
          domain: null,
          name: "Adyen",
          sourceText: "Adyen",
          targetCompanyId: "00000000-0000-4000-8000-000000000515",
        },
      ],
      pending: [
        {
          sourceText: "Next Co",
          targetCompanyId: "00000000-0000-4000-8000-000000000514",
        },
      ],
      truncated: true,
      unidentified: [
        {
          reason: "no_match",
          sourceText: "Quill Data",
          targetCompanyId: "00000000-0000-4000-8000-000000000512",
        },
        {
          reason: "duplicate_company",
          sourceText: "Twin Co",
          targetCompanyId: "00000000-0000-4000-8000-000000000513",
        },
      ],
    });
  });

  it("returns a frozen view with no cost per company", () => {
    const projected = toAutonomousSourcingRoleView(
      view({ targets: [target({ lookupCostMicroUsd: 7_000 })] }),
    );
    expect(Object.isFrozen(projected)).toBe(true);
    expect(Object.isFrozen(projected.companies.pending)).toBe(true);
    expect(JSON.stringify(projected)).not.toContain("7000");
  });
});
