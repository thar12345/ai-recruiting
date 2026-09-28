import { describe, expect, it } from "vitest";

import type {
  SourcingChecklistRequirement,
  SourcingChecklistRule,
  SourcingChecklistSpec,
} from "@provena/contracts";

import { deriveSafeNarrowing } from "../src/sourcing-safe-narrowing.ts";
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
    const spec = checklistSpec([
      requirement({
        id: "employer-only",
        rule: {
          kind: "employer",
          quantifier: "any",
          companyIds: [1],
          values: ["Ramp"],
        },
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
