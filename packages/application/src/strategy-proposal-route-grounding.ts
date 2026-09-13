import type {
  StrategyContentV2,
  StrategyContentV3,
  StrategyFiltersV3,
} from "@provena/domain";

import {
  strategyCompanyCohortIsGrounded,
  type StrategyCompanyCohortGroundingItem,
} from "./strategy-company-cohort.ts";
import { strategyRankedRoutesWithUngroundedQueries } from "./strategy-ranked-route-grounding.ts";

type ProposalContent = StrategyContentV2 | StrategyContentV3;

function itemsWithText(
  value: unknown,
): readonly StrategyCompanyCohortGroundingItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item: unknown) => {
    if (typeof item !== "object" || item === null) return [];
    const { section, text } = item as { section?: unknown; text?: unknown };
    return typeof text === "string"
      ? [{ section: typeof section === "string" ? section : "", text }]
      : [];
  });
}

function routedFilters(content: ProposalContent): StrategyFiltersV3 | null {
  return content.filters.schemaVersion === 3 ? content.filters : null;
}

/**
 * A base Strategy's own ranked queries and cohort companies were grounded when
 * that version was generated or confirmed, so a proposal may keep them.
 */
function baseRouteEvidence(base: StrategyFiltersV3 | null) {
  const queries: string[] = [];
  const companies: StrategyCompanyCohortGroundingItem[] = [];
  for (const route of base?.routes ?? []) {
    if (route.kind === "ranked") queries.push(route.query);
    if (route.kind === "company_cohort") {
      for (const text of [
        ...route.companyQuery.companyNames,
        ...route.companyQuery.companyDomains,
      ]) {
        companies.push({ section: "strategy", text });
      }
    }
  }
  return { companies, queries };
}

function proposalRoutesAreGrounded(
  input: Readonly<{
    afterContent: ProposalContent;
    baseContent: ProposalContent;
    companyEvidence: readonly StrategyCompanyCohortGroundingItem[];
    queryEvidence: readonly string[];
  }>,
): boolean {
  const after = routedFilters(input.afterContent);
  if (after === null) return true;
  const base = baseRouteEvidence(routedFilters(input.baseContent));
  return (
    strategyRankedRoutesWithUngroundedQueries(after, [
      ...input.queryEvidence,
      ...base.queries,
    ]).length === 0 &&
    strategyCompanyCohortIsGrounded(after, [
      ...input.companyEvidence,
      ...base.companies,
    ])
  );
}

/**
 * An expansion's ranked query words come from the Brains, the Strategy's own
 * filter values or a base query, and its cohort companies from a Company
 * Brain item or the base Strategy.
 */
export function strategyExpansionProposalRoutesAreGrounded(
  input: Readonly<{
    baseContent: ProposalContent;
    companyBrain: unknown;
    roleBrain: unknown;
  }>,
  afterContent: ProposalContent,
): boolean {
  const companyBrain = itemsWithText(input.companyBrain);
  return proposalRoutesAreGrounded({
    afterContent,
    baseContent: input.baseContent,
    companyEvidence: companyBrain,
    queryEvidence: [
      ...itemsWithText(input.roleBrain).map((item) => item.text),
      ...companyBrain.map((item) => item.text),
    ],
  });
}

/**
 * A recent-feedback review carries no Brain, so its ranked query words come
 * from the Strategy, a base query or a cited feedback reason, and it may name
 * only cohort companies the base Strategy already names.
 */
export function strategyFeedbackReviewProposalRoutesAreGrounded(
  input: Readonly<{
    baseContent: ProposalContent;
    feedbackInputs: readonly Readonly<{ reasonText: string | null }>[];
  }>,
  afterContent: ProposalContent,
): boolean {
  return proposalRoutesAreGrounded({
    afterContent,
    baseContent: input.baseContent,
    companyEvidence: [],
    queryEvidence: input.feedbackInputs.flatMap((feedback) =>
      feedback.reasonText === null ? [] : [feedback.reasonText],
    ),
  });
}
