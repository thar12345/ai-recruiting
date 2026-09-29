/**
 * S4 (PRO-304). Safe narrowing turns a checklist's own `role_tenure_months`/
 * `company_tenure_months` requirements into one recall-safe pool filter on
 * `current_role_tenure_months` -- the one derived-only pool key
 * (`sourcingChecklistDerivedPoolFieldKeys`, `@provena/contracts`) that lets
 * the checklist's recall-safe pool shrink from a tenure requirement without
 * ever dropping someone the checklist evaluator would still show as a Match
 * or a Near-miss.
 *
 * The safety argument: `evaluateSourcingChecklist`'s own near-miss threshold
 * (`sourcing-checklist-evaluator.ts`) only requires a numeric predicate's
 * closeness to reach 0.5, which its `numericCloseness` formula reaches at
 * exactly *half* the requirement's own effective allowance past the bound.
 * This module instead widens by the *full* effective allowance -- always at
 * least as wide as the half-allowance a near-miss actually needs -- so the
 * derived filter can only ever admit a superset of what "Match or Near-miss"
 * could mean for that one predicate. `role_tenure_months` and
 * `company_tenure_months` are both evaluated against the person's *current*
 * role/company only (`evaluateRoleTenureRule`/`evaluateCompanyTenureRule`),
 * so this filter's own `current.start_date`-scoped meaning matches exactly.
 * Concurrent current positions (more than one open-ended `currentEmployment`
 * entry) do not break this: the evaluator scores only its own
 * `selectCurrentRoleEntry` pick (the latest-starting one), and the derived
 * filter is computed purely from the requirement's own bounds -- never from
 * any profile -- so whatever entry the evaluator picks, if its months value
 * keeps that predicate at Match or Near-miss, that exact entry already lies
 * inside the widened window this module derives. A person's other, unrelated
 * current positions may fall outside that window; that never matters, because
 * a provider pool filter on an array field like `current.start_date` admits
 * the person the moment *any* entry of theirs satisfies it.
 *
 * Where it never applies: only requirements reached through the top level or
 * nested `and` groups are narrowed. A tenure predicate inside an `or` or a
 * `not` group is never touched, because a candidate could satisfy that
 * `or`/`not` requirement through a branch this filter knows nothing about --
 * narrowing on the tenure branch alone could then wrongly exclude someone who
 * passes through the other one. `employer`, `employer_definition`, `school`
 * and every other predicate kind never contribute a bound either; only
 * `role_tenure_months` and `company_tenure_months` do.
 *
 * No `asOfDateUtc` is threaded through here on purpose: the derived filter is
 * stored in months, exactly like the requirement it came from, and the
 * existing compiler (`sourcing-search-compiler.ts`'s `tenure_months` case)
 * is what turns months into a `start_date` bound at compile time, using
 * whatever `asOfDateUtc` that call supplies. Storing months keeps
 * `complete_sourcing_chat_turn`'s "spec identical to base" comparison stable
 * from one day to the next; only the *display* of a derived bound ("started
 * after Sep 2021") needs today's date, and that is a view concern.
 */

import {
  sourcingChecklistDefaultAllowance,
  type SourcingChecklistFilter,
  type SourcingChecklistRequirement,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
} from "@provena/contracts";

type NarrowingContribution = Readonly<{ requirementId: string; value: number }>;

function isDerivedFilter(filter: SourcingChecklistFilter): boolean {
  return filter.derived !== null && filter.derived !== undefined;
}

/**
 * Descends into a requirement's rule tree, collecting one contribution per
 * `role_tenure_months`/`company_tenure_months` predicate reached through the
 * top level or a nested `and` group -- never through `or` or `not`. `allowance`
 * is the requirement's own effective allowance (explicit value, or the rule's
 * own default), computed once per requirement by the caller exactly the way
 * `evaluateRequirement` (`sourcing-checklist-evaluator.ts`) computes it, so
 * the two stay in lockstep.
 */
function collectRoleTenureContributions(
  rule: SourcingChecklistRule,
  allowance: Readonly<{ max: number | null; min: number | null }>,
  requirementId: string,
  mins: NarrowingContribution[],
  maxes: NarrowingContribution[],
): void {
  if (rule.kind === "group") {
    if (rule.op !== "and") return;
    for (const child of rule.rules) {
      collectRoleTenureContributions(
        child,
        allowance,
        requirementId,
        mins,
        maxes,
      );
    }
    return;
  }

  if (rule.kind === "role_tenure_months") {
    if (rule.min !== null) {
      const widenedMin = rule.min - (allowance.min ?? 0);
      if (widenedMin > 0) mins.push({ requirementId, value: widenedMin });
    }
    if (rule.max !== null) {
      maxes.push({
        requirementId,
        value: rule.max + (allowance.max ?? 0),
      });
    }
    return;
  }

  if (rule.kind === "company_tenure_months") {
    // A role cannot start before the company stint it belongs to, so a
    // company-tenure ceiling is also a safe (wider) ceiling on the *role's*
    // start date. The company-tenure floor is never sent: an internal
    // promotion restarts the role's own start date, so a long company
    // tenure carries no lower bound on role tenure at all.
    if (rule.max !== null) {
      maxes.push({
        requirementId,
        value: rule.max + (allowance.max ?? 0),
      });
    }
    return;
  }

  // employer, employer_definition, promotion_count, title_held, school and
  // years_of_experience never narrow the pool.
}

function effectiveAllowance(
  requirement: SourcingChecklistRequirement,
): Readonly<{ max: number | null; min: number | null }> {
  const defaults = sourcingChecklistDefaultAllowance(requirement.rule);
  return Object.freeze({
    max: requirement.allowance.max ?? defaults.max,
    min: requirement.allowance.min ?? defaults.min,
  });
}

/** First-seen order, deduplicated -- stable across calls given the same
 * requirement order, which is what makes `deriveSafeNarrowing` idempotent. */
function dedupedRequirementIds(
  contributions: readonly NarrowingContribution[],
): readonly string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];
  for (const contribution of contributions) {
    if (seen.has(contribution.requirementId)) continue;
    seen.add(contribution.requirementId);
    ordered.push(contribution.requirementId);
  }
  return Object.freeze(ordered);
}

/**
 * Recomputes the checklist's one safe `current_role_tenure_months` pool
 * filter from its `role_tenure_months`/`company_tenure_months` requirements,
 * dropping every existing `derived` filter first: this is a pure recompute,
 * never an incremental patch, and calling it twice in a row is a no-op (an
 * unchanged spec reference is returned when nothing changed).
 */
export function deriveSafeNarrowing(
  spec: SourcingChecklistSpec,
): SourcingChecklistSpec {
  const withoutDerived = spec.filters.filter(
    (filter) => !isDerivedFilter(filter),
  );

  const mins: NarrowingContribution[] = [];
  const maxes: NarrowingContribution[] = [];
  for (const requirement of spec.requirements) {
    collectRoleTenureContributions(
      requirement.rule,
      effectiveAllowance(requirement),
      requirement.id,
      mins,
      maxes,
    );
  }

  if (mins.length === 0 && maxes.length === 0) {
    if (withoutDerived.length === spec.filters.length) return spec;
    return Object.freeze({
      ...spec,
      filters: withoutDerived,
    }) as SourcingChecklistSpec;
  }

  const min =
    mins.length === 0
      ? null
      : mins.reduce(
          (widest, entry) => Math.max(widest, entry.value),
          -Infinity,
        );
  const max =
    maxes.length === 0
      ? null
      : maxes.reduce(
          (narrowest, entry) => Math.min(narrowest, entry.value),
          Infinity,
        );

  const derivedFilter = {
    companyIds: null,
    derived: {
      fromRequirementIds: dedupedRequirementIds([...mins, ...maxes]),
    },
    field: "current_role_tenure_months",
    max,
    min,
    mode: "include",
    radiusKm: null,
    values: null,
  } as SourcingChecklistFilter;

  return Object.freeze({
    ...spec,
    filters: [...withoutDerived, derivedFilter],
  }) as SourcingChecklistSpec;
}
