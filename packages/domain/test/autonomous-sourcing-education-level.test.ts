import { describe, expect, it } from "vitest";

import vectors from "../src/autonomous-sourcing/education-level.vectors.json" with { type: "json" };
import {
  autonomousSourcingDegreeLevel,
  autonomousSourcingMeetsEducationLevel,
  autonomousSourcingPersonaSearchClaimOutcomes,
  autonomousSourcingPersonaSearchCodeCheckReasons,
  autonomousSourcingPersonaSearchDispatchOutcomes,
  autonomousSourcingPersonaSearchDropCountKeys,
  autonomousSourcingPersonaSearchFilterCountKeys,
  autonomousSourcingPersonaSearchPersistOutcomes,
  autonomousSourcingPersonaSearchSettleOutcomes,
  autonomousSourcingRolePersonaEducationLevels,
  type AutonomousSourcingRolePersonaEducationLevel,
} from "../src/index.js";

describe("autonomous sourcing degree levels", () => {
  it.each(vectors.degrees)("reads $degree as $level", (vector) => {
    expect(autonomousSourcingDegreeLevel(vector.degree)).toBe(vector.level);
  });

  it.each(vectors.meets)("requires $required of $degrees: $meets", (vector) => {
    expect(
      autonomousSourcingMeetsEducationLevel(
        vector.degrees,
        vector.required as AutonomousSourcingRolePersonaEducationLevel,
      ),
    ).toBe(vector.meets);
  });

  it("has a vector for every persona education level", () => {
    const required = new Set(vectors.meets.map((vector) => vector.required));
    for (const level of autonomousSourcingRolePersonaEducationLevels) {
      expect(required.has(level)).toBe(true);
    }
  });
});

describe("autonomous sourcing persona search run lists", () => {
  // Each list is a literal in SQL as well. Pinning it here makes a change a deliberate edit of both.
  const pinned: ReadonlyArray<readonly [string, readonly string[], string[]]> =
    [
      [
        "code check reasons",
        autonomousSourcingPersonaSearchCodeCheckReasons,
        [
          "employer",
          "excludedEmployer",
          "title",
          "location",
          "experience",
          "tenure",
          "pastEmployer",
          "education",
        ],
      ],
      [
        "filter count keys",
        autonomousSourcingPersonaSearchFilterCountKeys,
        [
          "quarantined",
          "employer",
          "excludedEmployer",
          "title",
          "location",
          "experience",
          "tenure",
          "pastEmployer",
          "education",
        ],
      ],
      [
        "drop count keys",
        autonomousSourcingPersonaSearchDropCountKeys,
        [
          "quarantined",
          "employer",
          "excludedEmployer",
          "title",
          "location",
          "experience",
          "tenure",
          "pastEmployer",
          "education",
          "suppressed",
          "pipeline",
          "duplicate",
          "identityConflict",
          "redactedProfile",
        ],
      ],
      [
        "claim outcomes",
        autonomousSourcingPersonaSearchClaimOutcomes,
        [
          "claimed",
          "done",
          "waiting",
          "not_enabled",
          "role_inactive",
          "cycle_cap_reached",
          "monthly_cap_reached",
          "stale",
          "not_planned",
          "not_role_personas",
          "not_found",
          "invalid_request",
        ],
      ],
      [
        "dispatch outcomes",
        autonomousSourcingPersonaSearchDispatchOutcomes,
        [
          "dispatched",
          "already_dispatched",
          "already_settled",
          "persona_retired",
          "company_skipped",
          "waiting",
          "not_enabled",
          "role_inactive",
          "cycle_cap_reached",
          "monthly_cap_reached",
          "stale",
          "not_found",
          "invalid_request",
        ],
      ],
      [
        "persist outcomes",
        autonomousSourcingPersonaSearchPersistOutcomes,
        [
          "persisted",
          "replayed",
          "already_settled",
          "stale",
          "lease_expired",
          "connection_unavailable",
          "invalid_request",
          "not_found",
        ],
      ],
      [
        "settle outcomes",
        autonomousSourcingPersonaSearchSettleOutcomes,
        [
          "settled",
          "late_cost_recorded",
          "unchanged",
          "invalid_request",
          "not_found",
        ],
      ],
    ];

  it.each(pinned)("keeps the %s as written", (_name, actual, expected) => {
    expect([...actual]).toEqual(expected);
  });

  it.each(pinned)("freezes the %s", (_name, actual) => {
    expect(Object.isFrozen(actual)).toBe(true);
  });
});
