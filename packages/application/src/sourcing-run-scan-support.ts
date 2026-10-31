/**
 * The two pure helpers both providers' scan pages share, kept apart from
 * `sourcing-run-scan.ts` so the Exa page body can use them without importing
 * the module that routes to it.
 */

import {
  forEachSourcingChecklistPredicate,
  type SourcingChecklistAnySpec,
  type SourcingChecklistCompanyId,
  type SourcingChecklistRule,
  type SourcingRunRequirementPassCount,
} from "@provena/contracts";

/** Deadline, from page-claim time, for the whole company-facts phase (S3
 * §6): comfortably inside the 180 s job lease alongside the up-to-30 s
 * search call and persistence. */
export const companyFactsDeadlineMilliseconds = 120_000;

/**
 * Whether this spec's requirements or ranking need the company-facts cache
 * at all -- a scan with neither an `employer_definition` requirement nor an
 * `employer_growth` preference makes zero company-facts calls, even when the
 * caller wires the ports in.
 */
export function sourcingChecklistSpecNeedsCompanyFacts(
  spec: SourcingChecklistAnySpec,
): boolean {
  for (const requirement of spec.requirements) {
    let found = false;
    const rule: SourcingChecklistRule<SourcingChecklistCompanyId> =
      requirement.rule;
    forEachSourcingChecklistPredicate(rule, (predicate) => {
      if (predicate.kind === "employer_definition") found = true;
    });
    if (found) return true;
  }
  return spec.ranking.some(
    (criterion) =>
      criterion.kind === "signal" && criterion.signal === "employer_growth",
  );
}

/** Every requirement's pass count on this page, from the evaluator's own
 * output -- a row the evaluator never saw (quarantined at normalization)
 * contributes to none of them, and a requirement with zero passes on this
 * page is still reported at 0, never omitted. */
/** Exported for the e2e checklist fixture, which settles a synthetic scan
 * page directly against the SQL doors and must derive the same
 * `p_requirement_pass_counts` value `runSourcingScanPage` would, rather than
 * approximating it. */
export function requirementPassCountsForPage(
  requirementIds: readonly string[],
  evaluated: readonly Readonly<{
    checklistEvidence: Readonly<{
      requirements: readonly Readonly<{ id: string; status: string }>[];
    }>;
  }>[],
): readonly SourcingRunRequirementPassCount[] {
  const counts = new Map<string, number>(requirementIds.map((id) => [id, 0]));
  for (const row of evaluated) {
    for (const requirement of row.checklistEvidence.requirements) {
      if (requirement.status === "pass" && counts.has(requirement.id)) {
        counts.set(requirement.id, (counts.get(requirement.id) ?? 0) + 1);
      }
    }
  }
  return Object.freeze(
    [...counts.entries()].map(([id, passedCount]) =>
      Object.freeze({ id, passedCount }),
    ),
  );
}
