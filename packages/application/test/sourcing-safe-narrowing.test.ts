import { describe, expect, it } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistRule,
  SourcingChecklistSpec,
} from "@provena/contracts";

import { sourcingAgeEstimateRules } from "../src/sourcing-age-estimate-rules.ts";
import {
  deriveSafeNarrowing,
  sourcingExperienceNarrowingMarginYears,
} from "../src/sourcing-safe-narrowing.ts";
import {
  buildEmployerStints,
  monthsBetween,
  readProfile,
  selectCurrentRoleEntry,
} from "../src/sourcing-profile-facts.ts";

function requirement(
  overrides: Partial<SourcingChecklistRequirement> & { id: string },
): SourcingChecklistRequirement {
  return {
    label: "Requirement",
    rule: { kind: "promotion_count", min: 1, max: null },
    allowance: { min: null, max: null },
    origin: "agent",
    ...overrides,
  } as SourcingChecklistRequirement;
}

function poolFilter() {
  return {
    companyIds: null,
    field: "current_title" as const,
    max: null,
    min: null,
    mode: "include" as const,
    radiusKm: null,
    values: ["Engineer"],
  };
}

function checklistSpec(
  requirements: readonly SourcingChecklistRequirement[],
  extraFilters: SourcingChecklistSpec["filters"] = [],
): SourcingChecklistSpec {
  return {
    kind: "checklist",
    schemaVersion: 1,
    filters: [poolFilter(), ...extraFilters],
    ranking: [],
    sort: "stable",
    requirements: [...requirements],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
}

function derivedFilterOf(spec: SourcingChecklistSpec) {
  return spec.filters.find(
    (filter) => filter.field === "current_role_tenure_months",
  );
}

function experienceFilterOf(spec: SourcingChecklistSpec) {
  return spec.filters.find((filter) => filter.field === "years_of_experience");
}

const floorYears = sourcingAgeEstimateRules.minimumAgeAtFirstJob;
const marginYears = sourcingExperienceNarrowingMarginYears;

function ageRequirement(
  id: string,
  max: number | null,
  options: { allowanceMax?: number | null; min?: number | null } = {},
): SourcingChecklistRequirement {
  return requirement({
    allowance: { min: null, max: options.allowanceMax ?? null },
    id,
    rule: { kind: "estimated_age", max, min: options.min ?? null },
  });
}

describe("deriveSafeNarrowing -- role_tenure_months", () => {
  it("widens both bounds by the effective allowance", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 48 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter).toBeDefined();
    // Default allowance for role_tenure_months is {min: 3, max: 12}.
    expect(filter?.min).toBe(12 - 3);
    expect(filter?.max).toBe(48 + 12);
    expect(filter?.mode).toBe("include");
    expect(filter?.derived).toEqual({ fromRequirementIds: ["role-tenure"] });
  });

  it("matches the SF acceptance example: max 48 widens to 60", () => {
    const spec = checklistSpec([
      requirement({
        id: "recent-promotion",
        rule: { kind: "role_tenure_months", min: null, max: 48 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter?.min).toBeNull();
    expect(filter?.max).toBe(60);
  });

  it("drops a widened min at or below zero, emitting no derived filter when nothing else narrows", () => {
    const spec = checklistSpec([
      requirement({
        id: "short-tenure",
        rule: { kind: "role_tenure_months", min: 2, max: null },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    // 2 - 3 (default min allowance) = -1 <= 0, so no min bound is sent, and
    // with no max bound either, no derived filter is emitted at all.
    expect(derivedFilterOf(derived)).toBeUndefined();
  });

  it("respects an explicit allowance over the rule's own default", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 48 },
        allowance: { min: 1, max: 5 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter?.min).toBe(11);
    expect(filter?.max).toBe(53);
  });
});

describe("deriveSafeNarrowing -- company_tenure_months", () => {
  it("emits a max bound but never a min bound", () => {
    const spec = checklistSpec([
      requirement({
        id: "company-tenure",
        rule: { kind: "company_tenure_months", min: 6, max: 24 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter).toBeDefined();
    // The company floor (6mo) never becomes a role-tenure lower bound: a
    // promotion restarts the role's own start date.
    expect(filter?.min).toBeNull();
    expect(filter?.max).toBe(24 + 12);
  });
});

describe("deriveSafeNarrowing -- scoping", () => {
  it("never narrows from a tenure predicate inside an `or` group", () => {
    const rule: SourcingChecklistRule = {
      kind: "group",
      op: "or",
      rules: [
        {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
        { kind: "role_tenure_months", min: 12, max: 24 },
      ],
    };
    const spec = checklistSpec([requirement({ id: "ramp-or-recent", rule })]);
    const derived = deriveSafeNarrowing(spec);
    expect(derivedFilterOf(derived)).toBeUndefined();
  });

  it("never narrows from a tenure predicate inside a `not` group", () => {
    const rule: SourcingChecklistRule = {
      kind: "group",
      op: "not",
      rules: [{ kind: "role_tenure_months", min: 12, max: 24 }],
    };
    const spec = checklistSpec([requirement({ id: "not-recent", rule })]);
    const derived = deriveSafeNarrowing(spec);
    expect(derivedFilterOf(derived)).toBeUndefined();
  });

  it("narrows conjuncts reached through a nested `and` group", () => {
    // The tenure conjunct is listed first so `sourcingChecklistDefaultAllowance`'s
    // own group-descent (mirrored here to match the evaluator exactly) resolves
    // the tenure defaults rather than the unrelated `employer` conjunct's own
    // (parameterless) defaults -- a documented quirk of that shared function,
    // not something this golden is exercising.
    const rule: SourcingChecklistRule = {
      kind: "group",
      op: "and",
      rules: [
        {
          kind: "group",
          op: "and",
          rules: [{ kind: "role_tenure_months", min: 12, max: 24 }],
        },
        {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
      ],
    };
    const spec = checklistSpec([requirement({ id: "ramp-and-recent", rule })]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter?.min).toBe(9);
    expect(filter?.max).toBe(36);
  });
});

describe("deriveSafeNarrowing -- intersection", () => {
  it("intersects bounds from several requirements: the largest min, the smallest max", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure-a",
        rule: { kind: "role_tenure_months", min: 12, max: 48 },
      }),
      requirement({
        id: "role-tenure-b",
        rule: { kind: "role_tenure_months", min: 24, max: 36 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    // Widened: a=[9,60], b=[21,48]. Intersection: min=max(9,21)=21, max=min(60,48)=48.
    expect(filter?.min).toBe(21);
    expect(filter?.max).toBe(48);
    expect(filter?.derived?.fromRequirementIds).toEqual([
      "role-tenure-a",
      "role-tenure-b",
    ]);
  });
});

describe("deriveSafeNarrowing -- fromRequirementIds", () => {
  it("names every contributing requirement, deduplicated in first-seen order", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
      requirement({
        id: "company-tenure",
        rule: { kind: "company_tenure_months", min: null, max: 30 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter?.derived?.fromRequirementIds).toEqual([
      "role-tenure",
      "company-tenure",
    ]);
  });
});

describe("deriveSafeNarrowing -- idempotence", () => {
  it("returns the identical spec reference when nothing changed", () => {
    // A requirement no derived key reads. A named employer is no longer one:
    // it derives a company filter (PRO-460).
    const spec = checklistSpec([
      requirement({
        id: "promoted",
        rule: { kind: "promotion_count", min: 1, max: null },
      }),
    ]);
    const once = deriveSafeNarrowing(spec);
    expect(once).toBe(spec);
    const twice = deriveSafeNarrowing(once);
    expect(twice).toBe(once);
  });

  it("recomputes identically on a second pass over a tenure requirement", () => {
    const spec = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
    ]);
    const once = deriveSafeNarrowing(spec);
    const twice = deriveSafeNarrowing(once);
    expect(twice.filters).toEqual(once.filters);
    expect(
      twice.filters.filter((f) => f.field === "current_role_tenure_months"),
    ).toHaveLength(1);
  });

  it("drops a stale derived filter with no tenure requirement left", () => {
    const withTenure = checklistSpec([
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
    ]);
    const derived = deriveSafeNarrowing(withTenure);
    const withoutRequirement: SourcingChecklistSpec = {
      ...derived,
      requirements: [],
    };
    const rederived = deriveSafeNarrowing(withoutRequirement);
    expect(derivedFilterOf(rederived)).toBeUndefined();
  });
});

describe("deriveSafeNarrowing -- safety under concurrent current positions", () => {
  // Mirrors `sourcing-checklist-evaluator.test.ts`'s own concurrent-current-
  // positions case: the evaluator's `selectCurrentRoleEntry` picks the
  // latest-starting current entry, while a provider pool filter on
  // `current.start_date` admits a person the moment *any* current entry of
  // theirs satisfies it. This proves the derived filter, computed purely
  // from the requirement (never from a profile), still keeps that exact
  // evaluator-selected entry inside its widened window -- so a concurrent,
  // very differently-tenured position can never cause an unsafe exclusion.
  const asOf = { precision: "day" as const, value: "2026-01-01" };

  function profileWithConcurrentCurrentPositions() {
    return readProfile({
      collectionEvidence: {
        currentEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 2,
        },
        employmentTruncated: false,
        pastEmployment: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
        schools: {
          invalidWithinLimitCount: 0,
          omittedByLimitCount: 0,
          receivedCount: 0,
        },
      },
      currentEmployment: [
        {
          companyId: 1,
          employerName: "Long Tenure Co",
          title: "Advisor",
          startDate: { precision: "month", value: "2020-01" },
          endDate: null,
        },
        {
          companyId: 2,
          employerName: "Recent Co",
          title: "SDR",
          startDate: { precision: "month", value: "2025-11" },
          endDate: null,
        },
      ],
      pastEmployment: [],
      schools: [],
    });
  }

  it("keeps the evaluator's selected (latest-start) entry inside the derived window", () => {
    // A requirement whose near-miss zone brackets the *recent* entry
    // (2 months tenure) but is far tighter than the long-tenured entry
    // (~6 years).
    const spec = checklistSpec([
      requirement({
        id: "recent-role",
        rule: { kind: "role_tenure_months", min: null, max: 3 },
      }),
    ]);
    const derived = deriveSafeNarrowing(spec);
    const filter = derivedFilterOf(derived);
    expect(filter?.max).toBe(3 + 12); // widened by the default 12-month ceiling

    const profile = profileWithConcurrentCurrentPositions();
    const selected = selectCurrentRoleEntry(profile);
    expect(selected?.employerName).toBe("Recent Co");
    const months = monthsBetween(selected!.startDate!, asOf);
    expect(months).not.toBeNull();
    // The evaluator's own selected entry (2 months) sits inside the derived
    // window, so a provider pool filter on this bound can never exclude it --
    // even though this same person's *other* concurrent entry (~6 years) sits
    // far outside it.
    expect(months!).toBeLessThanOrEqual(filter!.max!);

    const longTenureMonths = monthsBetween(
      { precision: "month", value: "2020-01" },
      asOf,
    );
    expect(longTenureMonths!).toBeGreaterThan(filter!.max!);
  });

  it("builds stints from the same concurrent-position profile without throwing", () => {
    // Sanity check that this fixture is shaped the way the evaluator's own
    // stint reader expects, so the golden above exercises real profile-facts
    // code rather than a hand-rolled shortcut.
    const profile = profileWithConcurrentCurrentPositions();
    const stints = buildEmployerStints(profile, asOf);
    expect(stints.some((stint) => stint.isCurrent)).toBe(true);
  });
});

describe("deriveSafeNarrowing -- estimated_age (T5, PRO-312)", () => {
  it("pins the age floor to 16 and the margin to 2", () => {
    expect(floorYears).toBe(16);
    expect(marginYears).toBe(2);
  });

  it("derives max - 16 + default allowance + 2 from a ceiling", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("under-22", 21)]),
    );
    const filter = experienceFilterOf(derived);
    expect(filter?.max).toBe(21 - floorYears + 2 + marginYears);
    expect(filter?.max).toBe(9);
    expect(filter?.min).toBeNull();
    expect(filter?.mode).toBe("include");
    expect(filter?.derived).toEqual({ fromRequirementIds: ["under-22"] });
  });

  it("ignores the minimum of a two-sided range", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("range", 25, { min: 21 })]),
    );
    expect(experienceFilterOf(derived)?.max).toBe(13);
    expect(experienceFilterOf(derived)?.min).toBeNull();
  });

  it("derives nothing from a minimum-only rule", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("over-30", null, { min: 30 })]),
    );
    expect(experienceFilterOf(derived)).toBeUndefined();
  });

  it("uses an explicit zero allowance", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("strict", 25, { allowanceMax: 0 })]),
    );
    expect(experienceFilterOf(derived)?.max).toBe(11);
  });

  it("clamps a negative ceiling to zero", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("tiny", 12, { allowanceMax: 0 })]),
    );
    expect(experienceFilterOf(derived)?.max).toBe(0);
  });

  it("drops a ceiling above the field's 60-year bound", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("old", 80)]),
    );
    expect(experienceFilterOf(derived)).toBeUndefined();
  });

  it("uses the group's resolved default allowance inside an `and` group", () => {
    // The first child resolves the group's defaults, exactly as the
    // evaluator does: role_tenure_months with a max gives allowance 12.
    const rule: SourcingChecklistRule = {
      kind: "group",
      op: "and",
      rules: [
        { kind: "role_tenure_months", min: null, max: 24 },
        { kind: "estimated_age", min: null, max: 25 },
      ],
    };
    const derived = deriveSafeNarrowing(
      checklistSpec([requirement({ id: "tenure-and-age", rule })]),
    );
    expect(experienceFilterOf(derived)?.max).toBe(
      25 - floorYears + 12 + marginYears,
    );
  });

  it.each(["or", "not"] as const)(
    "derives nothing from an age rule inside `%s`",
    (op) => {
      const rule: SourcingChecklistRule = {
        kind: "group",
        op,
        rules: [{ kind: "estimated_age", min: null, max: 25 }],
      };
      const derived = deriveSafeNarrowing(
        checklistSpec([requirement({ id: "grouped-age", rule })]),
      );
      expect(experienceFilterOf(derived)).toBeUndefined();
    },
  );

  it("takes the smallest of several ceilings and names both requirements", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("a", 25), ageRequirement("b", 30)]),
    );
    const filter = experienceFilterOf(derived);
    expect(filter?.max).toBe(13);
    expect(filter?.derived).toEqual({ fromRequirementIds: ["a", "b"] });
  });

  it("names only the contributors that survive the bound", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([ageRequirement("a", 25), ageRequirement("b", 80)]),
    );
    const filter = experienceFilterOf(derived);
    expect(filter?.max).toBe(13);
    expect(filter?.derived).toEqual({ fromRequirementIds: ["a"] });
  });

  it("derives whatever fields the pool uses", () => {
    const cityOnly = {
      ...checklistSpec([ageRequirement("under-22", 21)]),
      filters: [
        {
          companyIds: null,
          field: "person_city" as const,
          max: null,
          min: null,
          mode: "include" as const,
          radiusKm: null,
          values: ["Austin"],
        },
      ],
    } as SourcingChecklistSpec;
    expect(experienceFilterOf(deriveSafeNarrowing(cityOnly))?.max).toBe(9);

    const excludeTitleOnly = {
      ...cityOnly,
      filters: [
        { ...poolFilter(), mode: "exclude" as const },
        ...cityOnly.filters,
      ],
    } as SourcingChecklistSpec;
    expect(experienceFilterOf(deriveSafeNarrowing(excludeTitleOnly))?.max).toBe(
      9,
    );
  });

  it("writes both derived filters, tenure first", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([
        requirement({
          id: "role-tenure",
          rule: { kind: "role_tenure_months", min: null, max: 48 },
        }),
        ageRequirement("under-26", 25),
      ]),
    );
    expect(derived.filters.map((filter) => filter.field)).toEqual([
      "current_title",
      "current_role_tenure_months",
      "years_of_experience",
    ]);
    expect(derivedFilterOf(derived)?.derived).toEqual({
      fromRequirementIds: ["role-tenure"],
    });
    expect(experienceFilterOf(derived)?.derived).toEqual({
      fromRequirementIds: ["under-26"],
    });
  });

  it("leaves a tenure-only spec exactly as before the experience key existed", () => {
    const derived = deriveSafeNarrowing(
      checklistSpec([
        requirement({
          id: "role-tenure",
          rule: { kind: "role_tenure_months", min: 12, max: 48 },
        }),
      ]),
    );
    expect(derived.filters).toHaveLength(2);
    expect(derived.filters[1]).toEqual({
      companyIds: null,
      derived: { fromRequirementIds: ["role-tenure"] },
      field: "current_role_tenure_months",
      max: 60,
      min: 9,
      mode: "include",
      radiusKm: null,
      values: null,
    });
  });

  it("is idempotent with both derived filters", () => {
    const once = deriveSafeNarrowing(
      checklistSpec([
        requirement({
          id: "role-tenure",
          rule: { kind: "role_tenure_months", min: null, max: 48 },
        }),
        ageRequirement("under-26", 25),
      ]),
    );
    expect(deriveSafeNarrowing(once)).toEqual(once);
  });

  it("drops a stale derived experience filter once the age requirement is gone", () => {
    const withAge = deriveSafeNarrowing(
      checklistSpec([ageRequirement("under-26", 25)]),
    );
    const without = deriveSafeNarrowing({ ...withAge, requirements: [] });
    expect(experienceFilterOf(without)).toBeUndefined();
    expect(without.filters).toHaveLength(1);
  });

  it("derives nothing from graduation, alone or beside an age minimum", () => {
    const graduation = requirement({
      id: "recent-grad",
      rule: { kind: "years_since_graduation", min: null, max: 5 },
    });
    expect(
      experienceFilterOf(deriveSafeNarrowing(checklistSpec([graduation]))),
    ).toBeUndefined();
    expect(
      experienceFilterOf(
        deriveSafeNarrowing(
          checklistSpec([
            graduation,
            ageRequirement("over-30", null, { min: 30 }),
          ]),
        ),
      ),
    ).toBeUndefined();
  });

  it("derives nothing from gender, an employer definition or an experience requirement", () => {
    const spec = {
      ...checklistSpec([
        requirement({
          id: "gender",
          rule: { kind: "inferred_gender", value: "female" },
        }),
        requirement({
          id: "defined",
          rule: {
            definitionId: "high-growth",
            kind: "employer_definition",
            minMonths: null,
            quantifier: "any",
          },
        }),
        requirement({
          id: "experience",
          rule: { kind: "years_of_experience", min: null, max: 5 },
        }),
      ]),
    } as SourcingChecklistSpec;
    expect(experienceFilterOf(deriveSafeNarrowing(spec))).toBeUndefined();
  });
});

describe("deriveSafeNarrowing -- the age ceiling arithmetic", () => {
  // Mirrors the evaluator's ceiling-side closeness: full credit up to the
  // maximum, then a linear fall to zero across the allowance.
  function ceilingCloseness(age: number, max: number, allowance: number) {
    if (age <= max) return 1;
    if (allowance === 0) return 0;
    return 1 - (age - max) / allowance;
  }

  it("keeps every age that is not an outright failure inside the ceiling", () => {
    let checked = 0;
    for (let max = 16; max <= 70; max += 1) {
      for (const allowance of [0, 1, 2, 3, 5, 12]) {
        const derived = deriveSafeNarrowing(
          checklistSpec([
            ageRequirement("age", max, { allowanceMax: allowance }),
          ]),
        );
        const ceiling = experienceFilterOf(derived)?.max;
        if (ceiling === undefined || ceiling === null) continue;
        for (let age = 16; age <= 110; age += 1) {
          if (ceilingCloseness(age, max, allowance) <= 0) continue;
          // The largest span the age invariant allows: S < A - 15.
          const spanMonths = 12 * (age - 15) - 1;
          expect(spanMonths / 12 + 1).toBeLessThanOrEqual(ceiling);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("shows the ticket's own formula is one year short at a zero allowance", () => {
    const max = 25;
    const ticketCeiling = max - floorYears + 0;
    // A decided age of 25 (not a failure) with a span just under 10 years.
    const spanMonths = 12 * (25 - 15) - 1;
    expect(spanMonths / 12).toBeGreaterThan(ticketCeiling - 1);
    expect(spanMonths / 12 + 1).toBeGreaterThan(ticketCeiling);
  });
});

describe("deriveSafeNarrowing -- named companies (PRO-460)", () => {
  type Quantifier = "any" | "current" | "past";

  function employer(
    quantifier: Quantifier,
    companyIds: number[],
    values: string[],
  ): SourcingChecklistRule {
    return { kind: "employer", quantifier, companyIds, values };
  }

  function definition(quantifier: Quantifier = "any"): SourcingChecklistRule {
    return {
      definitionId: "high-growth",
      kind: "employer_definition",
      minMonths: null,
      quantifier,
    };
  }

  function group(
    op: "and" | "not" | "or",
    ...rules: SourcingChecklistRule[]
  ): SourcingChecklistRule {
    return { kind: "group", op, rules };
  }

  function companyFilters(spec: SourcingChecklistSpec) {
    return spec.filters.filter(
      (filter) =>
        filter.field === "current_company" ||
        filter.field === "past_company" ||
        filter.field === "any_company",
    );
  }

  function derive(
    ...requirements: SourcingChecklistRequirement[]
  ): SourcingChecklistSpec {
    return deriveSafeNarrowing(checklistSpec(requirements));
  }

  it('"Ramp": a required named employer filters on Ramp', () => {
    const [filter, ...rest] = companyFilters(
      derive(
        requirement({
          id: "worked-at-ramp",
          rule: employer("any", [689494], ["Ramp"]),
        }),
      ),
    );
    expect(rest).toHaveLength(0);
    expect(filter).toEqual({
      companyIds: [689494],
      derived: { fromRequirementIds: ["worked-at-ramp"] },
      field: "any_company",
      max: null,
      min: null,
      mode: "include",
      radiusKm: null,
      values: ["Ramp"],
    });
  });

  it('"Ramp or Rippling": an or of two named employers filters on both', () => {
    const [filter, ...rest] = companyFilters(
      derive(
        requirement({
          id: "ramp-or-rippling",
          rule: group(
            "or",
            employer("any", [689494], ["Ramp"]),
            employer("any", [31337], ["Rippling"]),
          ),
        }),
      ),
    );
    expect(rest).toHaveLength(0);
    expect(filter?.field).toBe("any_company");
    expect(filter?.companyIds).toEqual([689494, 31337]);
    expect(filter?.values).toEqual(["Ramp", "Rippling"]);
    expect(filter?.derived?.fromRequirementIds).toEqual(["ramp-or-rippling"]);
  });

  it('"Ramp or other high-growth startups": an or holding a company class adds no company filter', () => {
    const spec = checklistSpec([
      requirement({
        id: "ramp-or-growth",
        rule: group(
          "or",
          employer("any", [689494], ["Ramp"]),
          definition("any"),
        ),
      }),
    ]);
    expect(deriveSafeNarrowing(spec)).toBe(spec);
  });

  it('"High-growth startups": a lone employer definition adds no company filter', () => {
    const spec = checklistSpec([
      requirement({ id: "growth", rule: definition("any") }),
    ]);
    expect(deriveSafeNarrowing(spec)).toBe(spec);
  });

  it("a named employer beside a company class in an and still filters on the named one", () => {
    const [filter] = companyFilters(
      derive(
        requirement({
          id: "ramp-and-growth",
          rule: group("and", employer("any", [1], ["Ramp"]), definition()),
        }),
      ),
    );
    expect(filter?.values).toEqual(["Ramp"]);
  });

  it("an and keeps each child's own key", () => {
    const filters = companyFilters(
      derive(
        requirement({
          id: "now-and-before",
          rule: group(
            "and",
            employer("current", [1], ["Ramp"]),
            employer("past", [2], ["Rippling"]),
          ),
        }),
      ),
    );
    expect(filters.map((filter) => filter.field)).toEqual([
      "current_company",
      "past_company",
    ]);
  });

  describe("the key follows the quantifier", () => {
    it.each([
      ["current", "current_company"],
      ["past", "past_company"],
      ["any", "any_company"],
    ] as const)("%s -> %s", (quantifier, field) => {
      const filters = companyFilters(
        derive(
          requirement({
            id: "ramp",
            rule: employer(quantifier, [1], ["Ramp"]),
          }),
        ),
      );
      expect(filters.map((filter) => filter.field)).toEqual([field]);
    });

    it.each([
      ["current", "current", "current_company"],
      ["past", "past", "past_company"],
      ["current", "past", "any_company"],
      ["past", "any", "any_company"],
      ["current", "any", "any_company"],
    ] as const)("an or of %s and %s employers -> %s", (left, right, field) => {
      const filters = companyFilters(
        derive(
          requirement({
            id: "either",
            rule: group(
              "or",
              employer(left, [1], ["Ramp"]),
              employer(right, [2], ["Rippling"]),
            ),
          }),
        ),
      );
      expect(filters.map((filter) => filter.field)).toEqual([field]);
      expect(filters[0]?.companyIds).toEqual([1, 2]);
    });
  });

  it("an or of and groups unions every conjunct of every branch", () => {
    const [filter] = companyFilters(
      derive(
        requirement({
          id: "nested",
          rule: group(
            "or",
            group("and", employer("current", [1], ["Ramp"])),
            employer("past", [2], ["Rippling"]),
          ),
        }),
      ),
    );
    expect(filter?.field).toBe("any_company");
    expect(filter?.companyIds).toEqual([1, 2]);
  });

  it("a not group narrows nothing, whatever it contains", () => {
    const spec = checklistSpec([
      requirement({
        id: "not-ramp",
        rule: group("not", employer("any", [1], ["Ramp"])),
      }),
      requirement({
        id: "ramp-or-not",
        rule: group(
          "or",
          employer("any", [2], ["Rippling"]),
          group("not", employer("any", [3], ["Brex"])),
        ),
      }),
    ]);
    expect(deriveSafeNarrowing(spec)).toBe(spec);
  });

  it("an or with a non-employer branch narrows nothing", () => {
    const spec = checklistSpec([
      requirement({
        id: "ramp-or-tenure",
        rule: group("or", employer("any", [1], ["Ramp"]), {
          kind: "role_tenure_months",
          min: 12,
          max: 24,
        }),
      }),
    ]);
    expect(companyFilters(deriveSafeNarrowing(spec))).toEqual([]);
  });

  it("two required same-scope employers union their ids and names, naming both requirements", () => {
    const [filter, ...rest] = companyFilters(
      derive(
        requirement({ id: "ramp", rule: employer("any", [1], ["Ramp"]) }),
        requirement({
          id: "rippling",
          rule: employer("any", [2], ["Rippling"]),
        }),
      ),
    );
    expect(rest).toHaveLength(0);
    expect(filter?.companyIds).toEqual([1, 2]);
    expect(filter?.values).toEqual(["Ramp", "Rippling"]);
    expect(filter?.derived?.fromRequirementIds).toEqual(["ramp", "rippling"]);
  });

  it("requirements on different scopes each get their own filter", () => {
    const filters = companyFilters(
      derive(
        requirement({ id: "past", rule: employer("past", [1], ["Ramp"]) }),
        requirement({
          id: "now",
          rule: employer("current", [2], ["Rippling"]),
        }),
      ),
    );
    expect(filters.map((filter) => filter.field)).toEqual([
      "current_company",
      "past_company",
    ]);
  });

  it("deduplicates repeated ids and NFC-equal names across contributions", () => {
    const composed = "Caf\u00e9";
    const decomposed = "Cafe\u0301";
    const [filter] = companyFilters(
      derive(
        requirement({
          id: "first",
          rule: employer("any", [1, 2], ["Ramp", composed]),
        }),
        requirement({
          id: "second",
          rule: employer("any", [2, 3], [decomposed, "Ramp"]),
        }),
      ),
    );
    expect(filter?.companyIds).toEqual([1, 2, 3]);
    expect(filter?.values).toEqual(["Ramp", composed]);
  });

  it("keeps one name when two Crustdata ids share a canonical name", () => {
    const [filter] = companyFilters(
      derive(
        requirement({
          id: "ramps",
          rule: employer("any", [689494, 8_000_001], ["Ramp", "Ramp"]),
        }),
      ),
    );
    expect(filter?.companyIds).toEqual([689494, 8_000_001]);
    expect(filter?.values).toEqual(["Ramp"]);
  });

  it("drops a key whose union exceeds 50 ids and keeps the other keys", () => {
    const manyIds = Array.from({ length: 30 }, (_, index) => index + 1);
    const moreIds = Array.from({ length: 30 }, (_, index) => index + 100);
    const spec = deriveSafeNarrowing(
      checklistSpec([
        requirement({
          id: "a",
          rule: employer(
            "any",
            manyIds,
            manyIds.map((id) => `Company ${id}`),
          ),
        }),
        requirement({
          id: "b",
          rule: employer(
            "any",
            moreIds,
            moreIds.map((id) => `Company ${id}`),
          ),
        }),
        requirement({ id: "c", rule: employer("current", [5], ["Ramp"]) }),
      ]),
    );
    expect(companyFilters(spec).map((filter) => filter.field)).toEqual([
      "current_company",
    ]);
  });

  it("keeps a union of exactly 50 ids", () => {
    const ids = Array.from({ length: 50 }, (_, index) => index + 1);
    const [filter] = companyFilters(
      derive(
        requirement({
          id: "fifty",
          rule: employer(
            "any",
            ids,
            ids.map((id) => `Company ${id}`),
          ),
        }),
      ),
    );
    expect(filter?.companyIds).toHaveLength(50);
  });

  it("is idempotent: a second pass, whatever the filter order, recomputes the same filters", () => {
    const once = derive(
      requirement({ id: "ramp", rule: employer("past", [1], ["Ramp"]) }),
    );
    expect(deriveSafeNarrowing(once).filters).toEqual(once.filters);
    const twice = deriveSafeNarrowing(
      deriveSafeNarrowing({ ...once, filters: [...once.filters].reverse() }),
    );
    expect(companyFilters(twice)).toEqual(companyFilters(once));
  });

  it("removes the filter once the requirement is gone", () => {
    const once = derive(
      requirement({ id: "ramp", rule: employer("any", [1], ["Ramp"]) }),
    );
    expect(companyFilters(once)).toHaveLength(1);
    const without = deriveSafeNarrowing({ ...once, requirements: [] });
    expect(companyFilters(without)).toEqual([]);
    expect(without.filters).toEqual(checklistSpec([]).filters);
  });

  it("follows an edit to the requirement's companies", () => {
    const once = derive(
      requirement({ id: "ramp", rule: employer("any", [1], ["Ramp"]) }),
    );
    const edited = deriveSafeNarrowing({
      ...once,
      requirements: [
        requirement({ id: "ramp", rule: employer("any", [2], ["Rippling"]) }),
      ],
    });
    expect(companyFilters(edited)[0]?.companyIds).toEqual([2]);
  });

  it("writes the company filters after the tenure and experience filters", () => {
    const spec = derive(
      requirement({ id: "ramp", rule: employer("any", [1], ["Ramp"]) }),
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
      ageRequirement("age", 40),
    );
    expect(spec.filters.map((filter) => filter.field)).toEqual([
      "current_title",
      "current_role_tenure_months",
      "years_of_experience",
      "any_company",
    ]);
  });

  it("leaves a spec with no named employer byte-identical to the tenure and experience output", () => {
    const requirements = [
      requirement({
        id: "role-tenure",
        rule: { kind: "role_tenure_months", min: 12, max: 24 },
      }),
      ageRequirement("age", 40),
    ];
    const spec = deriveSafeNarrowing(checklistSpec(requirements));
    expect(spec.filters.map((filter) => filter.field)).toEqual([
      "current_title",
      "current_role_tenure_months",
      "years_of_experience",
    ]);
    expect(companyFilters(spec)).toEqual([]);
  });

  it("stamps no origin on a derived company filter", () => {
    const [filter] = companyFilters(
      derive(requirement({ id: "ramp", rule: employer("any", [1], ["Ramp"]) })),
    );
    expect(filter).not.toHaveProperty("origin");
  });
});
