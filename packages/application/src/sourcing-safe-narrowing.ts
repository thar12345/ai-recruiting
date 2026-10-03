/**
 * Safe narrowing turns a checklist's own requirements into recall-safe pool
 * filters on the derived-only pool keys
 * (`sourcingChecklistDerivedPoolFieldKeys`, `@provena/contracts`), so the
 * pool can shrink from a requirement without dropping someone the checklist
 * evaluator would still show as a Match or a Near-miss. There are two keys:
 * `current_role_tenure_months` (S4, PRO-304) from the tenure requirements,
 * and `years_of_experience` (T5, PRO-312) from an `estimated_age` ceiling.
 *
 * S4, the tenure key.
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
 *
 * T5 (PRO-312), the experience key. An `estimated_age` maximum `M`, reached
 * through the top level or an `and` group, derives
 * `years_of_experience <= M - 16 + allowance + 2`, where 16 is
 * `sourcingAgeEstimateRules.minimumAgeAtFirstJob`. The proof rests on the age
 * estimate never implying an age under 16 in the year of the earliest dated
 * job (the work-history floor in `estimateAge`): then an estimable age `A`
 * gives a career span `S < A - 15` years. A decided age leaf that is not an
 * outright failure has `A <= M` (no allowance) or `A <= M + allowance - 1`,
 * so `S < M + max(allowance - 1, 0) - 15`, and the ceiling is more than a
 * year above that. One of the two extra years is required because the span is
 * month-precise and the age year-precise; the other is slack for the
 * provider's own figure, which bounded probes on 2026-10-03 found to be a
 * floored count of employed months (overlaps merged, gaps excluded) and never
 * above our span. Only a ceiling narrows: a minimum says nothing about
 * career length. `years_since_graduation` derives nothing, because a graduation
 * year has no fixed relation to career length (a mature or part-time graduate
 * has worked for years before the degree), so no experience ceiling is a
 * superset for it. A ceiling above the field's 60-year bound narrows nothing
 * and is dropped. The compiler sends this filter as "at most N, or no
 * figure" (the catalog row's `missing` operator), so a person Crustdata has
 * no figure for stays in the pool and no pool guard is needed.
 *
 * Stated limits: the provider's figure is not ours, though it was never above
 * ours on any probed profile; and a person whose age cannot be estimated is
 * outside the guarantee, as a current role with no start date already is for
 * the tenure bound.
 */

import {
  sourcingChecklistDefaultAllowance,
  sourcingFieldCatalogRow,
  type SourcingChecklistFilter,
  type SourcingChecklistRequirement,
  type SourcingChecklistRule,
  type SourcingChecklistSpec,
} from "@provena/contracts";

import { sourcingAgeEstimateRules } from "./sourcing-age-estimate-rules.ts";

/** One year the proof needs (a month-precise span against a year-precise
 * age) plus one year of slack for the provider's own figure. */
export const sourcingExperienceNarrowingMarginYears = 2;

type NarrowingContribution = Readonly<{ requirementId: string; value: number }>;

function isDerivedFilter(filter: SourcingChecklistFilter): boolean {
  return filter.derived !== null && filter.derived !== undefined;
}

/**
 * Descends into a requirement's rule tree, collecting one contribution per
 * `role_tenure_months`/`company_tenure_months` predicate and one experience
 * ceiling per `estimated_age` maximum reached through the top level or a
 * nested `and` group -- never through `or` or `not`, so the "top level and
 * `and` only" rule lives in one place. `allowance` is the requirement's own
 * effective allowance (explicit value, or the rule's own default), computed
 * once per requirement by the caller exactly the way `evaluateRequirement`
 * (`sourcing-checklist-evaluator.ts`) computes it, so the two stay in
 * lockstep.
 */
function collectContributions(
  rule: SourcingChecklistRule,
  allowance: Readonly<{ max: number | null; min: number | null }>,
  requirementId: string,
  collected: Readonly<{
    experienceCeilings: NarrowingContribution[];
    maxes: NarrowingContribution[];
    mins: NarrowingContribution[];
  }>,
): void {
  if (rule.kind === "group") {
    if (rule.op !== "and") return;
    for (const child of rule.rules) {
      collectContributions(child, allowance, requirementId, collected);
    }
    return;
  }

  if (rule.kind === "role_tenure_months") {
    if (rule.min !== null) {
      const widenedMin = rule.min - (allowance.min ?? 0);
      if (widenedMin > 0)
        collected.mins.push({ requirementId, value: widenedMin });
    }
    if (rule.max !== null) {
      collected.maxes.push({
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
      collected.maxes.push({
        requirementId,
        value: rule.max + (allowance.max ?? 0),
      });
    }
    return;
  }

  if (rule.kind === "estimated_age") {
    // Only a ceiling narrows; a minimum says nothing about career length.
    if (rule.max !== null) {
      collected.experienceCeilings.push({
        requirementId,
        value:
          rule.max -
          sourcingAgeEstimateRules.minimumAgeAtFirstJob +
          (allowance.max ?? 0) +
          sourcingExperienceNarrowingMarginYears,
      });
    }
    return;
  }

  // employer, employer_definition, promotion_count, title_held, school,
  // years_of_experience, years_since_graduation and inferred_gender never
  // narrow the pool.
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
 * Recomputes the checklist's safe `current_role_tenure_months` and
 * `years_of_experience` pool filters from its requirements, dropping every
 * existing `derived` filter first: this is a pure recompute, never an
 * incremental patch, and calling it twice in a row is a no-op (an unchanged
 * spec reference is returned when nothing changed). The tenure filter comes
 * first so a spec with only tenure requirements is byte-identical to what it
 * was before the experience key existed.
 */
export function deriveSafeNarrowing(
  spec: SourcingChecklistSpec,
): SourcingChecklistSpec {
  const withoutDerived = spec.filters.filter(
    (filter) => !isDerivedFilter(filter),
  );

  const collected = {
    experienceCeilings: [] as NarrowingContribution[],
    maxes: [] as NarrowingContribution[],
    mins: [] as NarrowingContribution[],
  };
  for (const requirement of spec.requirements) {
    collectContributions(
      requirement.rule,
      effectiveAllowance(requirement),
      requirement.id,
      collected,
    );
  }
  const { maxes, mins } = collected;

  // A ceiling above the field's own bound narrows nothing and would fail the
  // row's bounds check, so it is dropped rather than clamped.
  const experienceBounds = sourcingFieldCatalogRow(
    "years_of_experience",
  ).bounds;
  const experienceCeilings = collected.experienceCeilings
    .map((entry) => ({ ...entry, value: Math.max(0, entry.value) }))
    .filter(
      (entry) =>
        experienceBounds === null || entry.value <= experienceBounds.max,
    );

  if (
    mins.length === 0 &&
    maxes.length === 0 &&
    experienceCeilings.length === 0
  ) {
    if (withoutDerived.length === spec.filters.length) return spec;
    return Object.freeze({
      ...spec,
      filters: withoutDerived,
    }) as SourcingChecklistSpec;
  }

  const derivedFilters: SourcingChecklistFilter[] = [];

  if (mins.length > 0 || maxes.length > 0) {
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
    derivedFilters.push({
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
    } as SourcingChecklistFilter);
  }

  if (experienceCeilings.length > 0) {
    derivedFilters.push({
      companyIds: null,
      derived: {
        fromRequirementIds: dedupedRequirementIds(experienceCeilings),
      },
      field: "years_of_experience",
      max: experienceCeilings.reduce(
        (narrowest, entry) => Math.min(narrowest, entry.value),
        Infinity,
      ),
      min: null,
      mode: "include",
      radiusKm: null,
      values: null,
    } as SourcingChecklistFilter);
  }

  return Object.freeze({
    ...spec,
    filters: [...withoutDerived, ...derivedFilters],
  }) as SourcingChecklistSpec;
}
