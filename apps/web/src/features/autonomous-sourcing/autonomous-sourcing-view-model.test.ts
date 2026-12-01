import { describe, expect, it } from "vitest";

import type { AutonomousSourcingHome } from "@provena/application";

import { toAutonomousSourcingHomeView } from "./autonomous-sourcing-view-model";

const modes = new Map([
  ["00000000-0000-4000-8000-000000000201", "per_company" as const],
  ["00000000-0000-4000-8000-000000000202", "role_personas" as const],
]);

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
  it("turns lock versions into exact strings and keeps readiness and order", () => {
    const view = toAutonomousSourcingHomeView(home, modes);

    expect(view.rows.map((row) => [row.roleTitle, row.lockVersion])).toEqual([
      ["Staff Engineer", "0"],
      ["Designer", "9007199254740993"],
    ]);
    expect(view.rows[0]).toEqual({
      companyName: "Alpha Co",
      enabled: false,
      lockVersion: "0",
      personaMode: "per_company",
      readiness: "company_brain_missing",
      roleId: "00000000-0000-4000-8000-000000000201",
      roleTitle: "Staff Engineer",
    });
    expect(view.truncated).toBe(true);
  });

  it("carries the persona mode of each Role", () => {
    expect(
      toAutonomousSourcingHomeView(home, modes).rows.map((row) => [
        row.roleTitle,
        row.personaMode,
      ]),
    ).toEqual([
      ["Staff Engineer", "per_company"],
      ["Designer", "role_personas"],
    ]);
  });

  it("refuses a Role whose mode was not read, so no switch is drawn for it", () => {
    expect(() =>
      toAutonomousSourcingHomeView(
        home,
        new Map([["00000000-0000-4000-8000-000000000201", "per_company"]]),
      ),
    ).toThrow("persona mode");
  });

  it("is frozen and serialisable", () => {
    const view = toAutonomousSourcingHomeView(home, modes);

    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.rows)).toBe(true);
    expect(JSON.parse(JSON.stringify(view))).toEqual(view);
  });
});
