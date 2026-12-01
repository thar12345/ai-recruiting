import { describe, expect, it } from "vitest";

import {
  autonomousSourcingRolePersonaAddOutcomes,
  autonomousSourcingRolePersonaChangeOutcomes,
  autonomousSourcingRolePersonaEditContextOutcomes,
  autonomousSourcingRolePersonaEditOutcomes,
  autonomousSourcingRolePersonaEditRefusalReasons,
  autonomousSourcingRolePersonaMemberActions,
  autonomousSourcingRolePersonaRetireNoteLength,
  findAutonomousSourcingRolePersonaBandAdjustment,
  type AutonomousSourcingRolePersonaSpec,
} from "../src/index.js";

// Each list is a literal in SQL as well. Pinning it here makes a change a deliberate edit of both.
const pinned: ReadonlyArray<readonly [string, readonly string[], string[]]> = [
  [
    "member actions",
    autonomousSourcingRolePersonaMemberActions,
    ["edited", "added", "retired", "restored", "released"],
  ],
  [
    "edit outcomes",
    autonomousSourcingRolePersonaEditOutcomes,
    [
      "edited",
      "replayed",
      "unchanged",
      "stale",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
      "persona_not_found",
      "persona_retired",
      "spec_invalid",
      "company_not_offered",
      "label_duplicate",
      "idempotency_conflict",
    ],
  ],
  [
    "add outcomes",
    autonomousSourcingRolePersonaAddOutcomes,
    [
      "added",
      "replayed",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
      "spec_invalid",
      "company_not_offered",
      "persona_count",
      "label_duplicate",
      "idempotency_conflict",
    ],
  ],
  [
    "change outcomes",
    autonomousSourcingRolePersonaChangeOutcomes,
    [
      "retired",
      "restored",
      "released",
      "replayed",
      "unchanged",
      "stale",
      "actor_forbidden",
      "invalid_request",
      "role_not_found",
      "not_role_personas",
      "persona_not_found",
      "last_persona",
      "persona_count",
      "label_duplicate",
      "idempotency_conflict",
    ],
  ],
  [
    "edit context outcomes",
    autonomousSourcingRolePersonaEditContextOutcomes,
    ["loaded", "actor_forbidden", "role_not_found", "not_role_personas"],
  ],
  [
    "edit refusal reasons",
    autonomousSourcingRolePersonaEditRefusalReasons,
    ["outside_seniority_band", "brief_not_ready", "note_invalid"],
  ],
];

function spec(
  titles: readonly string[],
  years: { min: number; max: number | null },
): AutonomousSourcingRolePersonaSpec {
  return {
    currentEmployers: ["00000000-0000-4000-8000-000000000001"],
    educationLevel: "none",
    employment: "current",
    experienceYears: years,
    locations: [],
    minTenureMonths: 0,
    pastEmployers: [],
    schemaVersion: 2,
    titles,
  };
}

describe("autonomous sourcing role persona edit vocabulary", () => {
  it.each(pinned)("pins the %s literally", (_name, actual, expected) => {
    expect([...actual]).toEqual(expected);
  });

  it.each(pinned)("has no repeated value in the %s", (_name, actual) => {
    expect(new Set(actual).size).toBe(actual.length);
  });

  it("pins the retire note length", () => {
    expect(autonomousSourcingRolePersonaRetireNoteLength).toBe(300);
  });
});

describe("findAutonomousSourcingRolePersonaBandAdjustment", () => {
  it("names the first title the band dropped", () => {
    expect(
      findAutonomousSourcingRolePersonaBandAdjustment(
        spec(["Payments Engineer", "Junior Engineer", "Intern"], {
          max: 8,
          min: 3,
        }),
        spec(["Payments Engineer"], { max: 8, min: 3 }),
      ),
    ).toEqual({ path: "spec.titles[1]" });
  });

  it("names the years when the range was narrowed or closed", () => {
    const titles = ["Payments Engineer"];
    expect(
      findAutonomousSourcingRolePersonaBandAdjustment(
        spec(titles, { max: 15, min: 1 }),
        spec(titles, { max: 10, min: 3 }),
      ),
    ).toEqual({ path: "spec.experienceYears" });
    expect(
      findAutonomousSourcingRolePersonaBandAdjustment(
        spec(titles, { max: null, min: 3 }),
        spec(titles, { max: 10, min: 3 }),
      ),
    ).toEqual({ path: "spec.experienceYears" });
  });

  it("names a dropped title before changed years", () => {
    expect(
      findAutonomousSourcingRolePersonaBandAdjustment(
        spec(["Payments Engineer", "Intern"], { max: 15, min: 1 }),
        spec(["Payments Engineer"], { max: 10, min: 3 }),
      ),
    ).toEqual({ path: "spec.titles[1]" });
  });

  it("returns null when the band changed nothing", () => {
    const same = spec(["Payments Engineer"], { max: 8, min: 3 });
    expect(
      findAutonomousSourcingRolePersonaBandAdjustment(same, same),
    ).toBeNull();
  });
});
