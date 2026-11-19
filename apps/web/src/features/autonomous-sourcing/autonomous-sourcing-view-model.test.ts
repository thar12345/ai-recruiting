import { describe, expect, it } from "vitest";

import type { AutonomousSourcingHome } from "@provena/application";

import { toAutonomousSourcingHomeView } from "./autonomous-sourcing-view-model";

const home: AutonomousSourcingHome = {
  policy: {
    companiesPerCycle: 15,
    cycleCapMicroUsd: 75_000_000,
    monthlyRoleCapMicroUsd: 500_500_000,
    policyVersionId: "00000000-0000-4000-8000-000000000301",
    profilesPerCompany: 50,
    versionNumber: 2,
  },
  roles: [
    {
      companyId: "00000000-0000-4000-8000-000000000401",
      companyName: "Alpha Co",
      enabled: false,
      enabledChangedAt: null,
      lockVersion: BigInt(0),
      pauseReason: null,
      readiness: "company_brain_missing",
      roleId: "00000000-0000-4000-8000-000000000201",
      roleTitle: "Staff Engineer",
    },
    {
      companyId: "00000000-0000-4000-8000-000000000401",
      companyName: "Alpha Co",
      enabled: true,
      enabledChangedAt: new Date("2026-11-19T17:00:00Z"),
      lockVersion: BigInt("9007199254740993"),
      pauseReason: "queue_full",
      readiness: "ready",
      roleId: "00000000-0000-4000-8000-000000000202",
      roleTitle: "Designer",
    },
  ],
  truncated: true,
};

describe("toAutonomousSourcingHomeView", () => {
  it("shows the stored policy numbers in dollars and counts", () => {
    expect(toAutonomousSourcingHomeView(home).limits).toEqual({
      companiesPerCycle: 15,
      cycleCapUsd: 75,
      monthlyRoleCapUsd: 500.5,
      profilesPerCompany: 50,
    });
  });

  it("turns lock versions into exact strings and keeps readiness and order", () => {
    const view = toAutonomousSourcingHomeView(home);

    expect(view.rows.map((row) => [row.roleTitle, row.lockVersion])).toEqual([
      ["Staff Engineer", "0"],
      ["Designer", "9007199254740993"],
    ]);
    expect(view.rows[0]).toEqual({
      companyName: "Alpha Co",
      enabled: false,
      lockVersion: "0",
      readiness: "company_brain_missing",
      roleId: "00000000-0000-4000-8000-000000000201",
      roleTitle: "Staff Engineer",
    });
    expect(view.truncated).toBe(true);
  });

  it("is frozen and serialisable", () => {
    const view = toAutonomousSourcingHomeView(home);

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.rows)).toBe(true);
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });
});
