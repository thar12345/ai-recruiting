/**
 * S7 (PRO-306). Which of a page's or sample's rows are worth a company-facts
 * lookup at all (plan 8.2 stage 3: facts, and history above all, are fetched
 * "only for employers that decide a candidate's pass/fail"). Kept beside, not
 * inside, `sourcing-company-facts.ts` because it needs the checklist
 * evaluator, which itself imports that module's arithmetic.
 *
 * Pure and deterministic, like the evaluator it calls: no clock, no fetch, no
 * database.
 */

import {
  forEachSourcingChecklistPredicate,
  type SourcingChecklistEmployerQuantifier,
  type SourcingChecklistAnySpec,
  type SourcingChecklistCompanyId,
  type SourcingChecklistRule,
} from "@provena/contracts";
import type { PartialCalendarDate } from "@provena/domain";

import {
  computeBand,
  evaluateSourcingChecklist,
  type RequirementResult,
  type SourcingChecklistEvaluatorInputRow,
} from "./sourcing-checklist-evaluator.ts";
import {
  buildEmployerStints,
  employerStintsForQuantifier,
  readProfile,
} from "./sourcing-profile-facts.ts";

export type SourcingCompanyFactsRowSelection<
  Row extends SourcingChecklistEvaluatorInputRow,
> = Readonly<{
  /** Rows whose `employer_definition` outcome can still change their band:
   * the only rows whose employers may need the expensive weekly history. */
  decidingRows: readonly Row[];
  /** Rows whose employers need at least a cheap snapshot: every deciding row,
   * plus (only when the spec ranks by `employer_growth`) every row that is
   * not hidden even without company facts. */
  snapshotRows: readonly Row[];
}>;

function employerDefinitionRequirementIds(
  spec: SourcingChecklistAnySpec,
): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const requirement of spec.requirements) {
    const rule: SourcingChecklistRule<SourcingChecklistCompanyId> =
      requirement.rule;
    forEachSourcingChecklistPredicate(rule, (predicate) => {
      if (predicate.kind === "employer_definition") ids.add(requirement.id);
    });
  }
  return ids;
}

function ranksByEmployerGrowth(spec: SourcingChecklistAnySpec): boolean {
  return spec.ranking.some(
    (criterion) =>
      criterion.kind === "signal" && criterion.signal === "employer_growth",
  );
}

/**
 * Evaluates every row with no company facts, then keeps the rows facts can
 * still matter to:
 *
 * - A row is **deciding** when some requirement containing an
 *   `employer_definition` predicate is not already `pass` (a named-employer
 *   sibling that already passed needs no lookup) and counting every such
 *   requirement as `pass` would leave the row's band above Hidden. A row two
 *   other requirements already fail can never be rescued by a definition, so
 *   it costs nothing.
 * - When the spec ranks by `employer_growth`, every row not Hidden without
 *   facts also needs its employers' snapshots, because the score reads them.
 *
 * The selection is an over-approximation by construction (a requirement such
 * as `and[employer_definition, title_held]` is treated as rescuable even when
 * its title half fails), never an under-approximation: a fetch it plans that a
 * full evaluation turns out not to need is a cached, reusable cost, whereas a
 * missing fetch would silently band a real match as unverified.
 */
export function selectRowsNeedingCompanyFacts<
  Row extends SourcingChecklistEvaluatorInputRow,
>(
  spec: SourcingChecklistAnySpec,
  rows: readonly Row[],
  asOfDateUtc: string,
): SourcingCompanyFactsRowSelection<Row> {
  const definitionRequirementIds = employerDefinitionRequirementIds(spec);
  const growthRanked = ranksByEmployerGrowth(spec);
  if (definitionRequirementIds.size === 0 && !growthRanked) {
    return Object.freeze({ decidingRows: [], snapshotRows: [] });
  }

  const withoutFacts = evaluateSourcingChecklist(spec, rows, { asOfDateUtc });
  const deciding: Row[] = [];
  const snapshot: Row[] = [];
  rows.forEach((row, index) => {
    const evaluated = withoutFacts[index]!;
    const results: readonly RequirementResult[] =
      evaluated.checklistEvidence.requirements;
    const hasUnresolvedDefinition = results.some(
      (result) =>
        definitionRequirementIds.has(result.id) && result.status !== "pass",
    );
    const isDeciding =
      hasUnresolvedDefinition &&
      computeBand(
        results.map((result) =>
          definitionRequirementIds.has(result.id) && result.status !== "pass"
            ? { ...result, closeness: 1, status: "pass" as const }
            : result,
        ),
      ).band !== "hidden";
    if (isDeciding) deciding.push(row);
    if (isDeciding || (growthRanked && evaluated.band !== "hidden")) {
      snapshot.push(row);
    }
  });
  return Object.freeze({
    decidingRows: Object.freeze(deciding),
    snapshotRows: Object.freeze(snapshot),
  });
}

function employerDefinitionQuantifiers(
  spec: SourcingChecklistAnySpec,
): ReadonlySet<SourcingChecklistEmployerQuantifier> {
  const quantifiers = new Set<SourcingChecklistEmployerQuantifier>();
  for (const requirement of spec.requirements) {
    const rule: SourcingChecklistRule<SourcingChecklistCompanyId> =
      requirement.rule;
    forEachSourcingChecklistPredicate(rule, (predicate) => {
      if (predicate.kind === "employer_definition") {
        quantifiers.add(predicate.quantifier);
      }
    });
  }
  return quantifiers;
}

/**
 * The distinct provider company ids a page's (or sample's) company-facts phase
 * must hold a snapshot for, from the rows `selectRowsNeedingCompanyFacts`
 * chose: for every deciding row, the stints the spec's `employer_definition`
 * quantifiers read (the union across every such leaf, through groups); and,
 * when the spec ranks by `employer_growth`, every stint of every snapshot row,
 * because that signal reads every employer. Stint-based, like every reader of
 * `CompanyFactsView`, so an employer with no dated entry (whose stint has no
 * `providerCompanyId`) is never bought. Sorted ascending, like
 * `collectEmployerCompanyIds`.
 *
 * The union is per spec, not per row's unresolved requirements: a group
 * evaluates every operand before it combines, and an `or` shows the first
 * operand at full closeness as its evidence, so skipping the scope of an
 * already-passed requirement could change which operand's evidence a row
 * carries.
 */
export function collectSnapshotCompanyIds<
  Row extends SourcingChecklistEvaluatorInputRow,
>(
  spec: SourcingChecklistAnySpec,
  selection: SourcingCompanyFactsRowSelection<Row>,
  asOfDateUtc: string,
): readonly string[] {
  const asOf: PartialCalendarDate = Object.freeze({
    precision: "day" as const,
    value: asOfDateUtc,
  });
  const quantifiers = employerDefinitionQuantifiers(spec);
  const ids = new Set<string>();

  for (const row of selection.decidingRows) {
    const stints = buildEmployerStints(readProfile(row.profileJson), asOf);
    for (const quantifier of quantifiers) {
      for (const stint of employerStintsForQuantifier(stints, quantifier)) {
        if (stint.providerCompanyId !== null) ids.add(stint.providerCompanyId);
      }
    }
  }
  if (ranksByEmployerGrowth(spec)) {
    for (const row of selection.snapshotRows) {
      for (const stint of buildEmployerStints(
        readProfile(row.profileJson),
        asOf,
      )) {
        if (stint.providerCompanyId !== null) ids.add(stint.providerCompanyId);
      }
    }
  }
  return Object.freeze([...ids].sort());
}
