import { describe, expect, it } from "vitest";

import { sampleRoles } from "./shared";
import {
  sampleMonthlyCapOptions,
  sampleSourcingByRole,
  sampleSourcingPolicy,
  sourcingRejectReasons,
  sourcingViews,
} from "./sourcing";

describe("the /v2 Sourcing sample data", () => {
  it("holds sourcing for every sample role, and only those", () => {
    expect(Object.keys(sampleSourcingByRole).sort()).toEqual(
      sampleRoles.map((role) => role.id).sort(),
    );
    for (const role of sampleRoles) {
      expect(sampleSourcingByRole[role.id].roleId).toBe(role.id);
    }
  });

  it("gives every queued result a verdict, checks and a sample LinkedIn link", () => {
    for (const sourcing of Object.values(sampleSourcingByRole)) {
      for (const result of sourcing.queue) {
        expect(result.checks.length, result.name).toBeGreaterThan(0);
        expect(result.linkedinUrl, result.name).toContain("provena-sample");
      }
    }
  });

  it("keeps ids unique inside each role", () => {
    for (const sourcing of Object.values(sampleSourcingByRole)) {
      for (const items of [
        sourcing.queue,
        sourcing.personas,
        sourcing.targets,
        sourcing.learnings,
        sourcing.exclusions,
      ]) {
        const ids = items.map((item) => item.id);
        expect(new Set(ids).size).toBe(ids.length);
      }
    }
  });

  it("exercises the empty and failing states the screen must show", () => {
    expect(sampleSourcingByRole.pe.queue).toEqual([]);
    expect(sampleSourcingByRole.ae.learnings).toEqual([]);
    expect(sampleSourcingByRole.pe.pause?.reason).toBe("low_approval");
    expect(sampleSourcingByRole.hod.pause?.reason).toBe("targets_exhausted");
    expect(sampleSourcingByRole.hod.unavailableViews).toEqual([
      "cycles",
      "personas",
    ]);
    expect(sampleSourcingByRole.fe.suggestion).not.toBeNull();
  });

  it("offers the monthly caps and the policy the screen shows", () => {
    expect(sampleMonthlyCapOptions).toEqual([250, 500, 1000, null]);
    expect(sampleSourcingPolicy.spendCapPerCycleUsd).toBe(75);
    expect(sourcingViews).toHaveLength(6);
    expect(sourcingRejectReasons).toHaveLength(7);
  });
});
