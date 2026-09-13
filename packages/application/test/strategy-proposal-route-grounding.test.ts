import {
  normalizeStrategyContentV3,
  type StrategyCompanyCohortQueryV3,
  type StrategyContentV3,
} from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  strategyExpansionProposalRoutesAreGrounded,
  strategyFeedbackReviewProposalRoutesAreGrounded,
} from "../src/index.ts";

function cohortQuery(
  overrides: Partial<StrategyCompanyCohortQueryV3> = {},
): StrategyCompanyCohortQueryV3 {
  return {
    acquisitionStatus: null,
    companyDomains: [],
    companyLimit: 5,
    companyNames: ["Northwind Ledger"],
    headcountGrowth: null,
    headcountTotal: null,
    industries: [],
    lastFundraiseBeforeMonths: null,
    ...overrides,
  };
}

/** A valid Filters V3 content with one filtered, one ranked and one cohort route. */
function content(
  overrides: Readonly<{
    companyQuery?: StrategyCompanyCohortQueryV3;
    query?: string;
  }> = {},
): StrategyContentV3 {
  const normalized = normalizeStrategyContentV3({
    criteria: {
      items: [
        {
          description: "Current job title is a backend engineer title.",
          effect: "positive",
          hardConstraintFilterIds: [],
          id: "backend_title",
          label: "Backend engineer title",
          magnitude: 2,
          ordinal: 0,
          weightLabel: "medium",
        },
      ],
      schemaVersion: 1,
    },
    filters: {
      hardConstraints: [],
      root: {
        children: [
          {
            field: "current_title",
            id: "core_ic",
            kind: "set",
            polarity: "include",
            values: ["Backend Engineer"],
          },
          {
            field: "current_title",
            id: "ranked_ic",
            kind: "set",
            polarity: "include",
            values: ["Software Engineer"],
          },
          {
            field: "any_title",
            id: "alumni",
            kind: "set",
            polarity: "include",
            values: ["Software Engineer"],
          },
        ],
        id: "root",
        kind: "any",
      },
      routes: [
        {
          childId: "core_ic",
          intent: "Core engineers",
          kind: "filtered",
          share: 40,
          sort: "profile_updated",
        },
        {
          childId: "ranked_ic",
          intent: "Payments engineers",
          kind: "ranked",
          query: overrides.query ?? "Software Engineer payments APIs",
          share: 30,
        },
        {
          childId: "alumni",
          companyQuery: overrides.companyQuery ?? cohortQuery(),
          employment: "recently_left",
          intent: "Left a competitor",
          kind: "company_cohort",
          leftWithinMonths: 12,
          share: 30,
          sort: "recently_changed_jobs",
        },
      ],
      schemaVersion: 3,
    },
  });
  if (!normalized.ok) throw new Error(normalized.error.code);
  return normalized.value;
}

const expansionInput = Object.freeze({
  baseContent: content(),
  companyBrain: [
    {
      key: "competitor",
      section: "competitor",
      text: "Competes with Northwind Ledger and Tailspin Payments.",
    },
  ],
  roleBrain: [
    {
      key: "must_have",
      section: "must_have",
      text: "Builds payments APIs and ledger services.",
    },
  ],
});

describe("expansion proposal route grounding", () => {
  it("accepts ranked and cohort routes grounded in the Brains or the base", () => {
    expect(
      strategyExpansionProposalRoutesAreGrounded(
        expansionInput,
        content({
          companyQuery: cohortQuery({
            companyLimit: 10,
            companyNames: ["Northwind Ledger", "Tailspin Payments"],
          }),
          query: "Software Engineer payments ledger services",
        }),
      ),
    ).toBe(true);
    expect(
      strategyExpansionProposalRoutesAreGrounded(
        { ...expansionInput, companyBrain: [], roleBrain: [] },
        content(),
      ),
    ).toBe(true);
  });

  it("refuses an invented query word or a company no source names", () => {
    expect(
      strategyExpansionProposalRoutesAreGrounded(
        expansionInput,
        content({ query: "Software Engineer quantum chemistry" }),
      ),
    ).toBe(false);
    expect(
      strategyExpansionProposalRoutesAreGrounded(
        expansionInput,
        content({
          companyQuery: cohortQuery({ companyNames: ["Globex Payments"] }),
        }),
      ),
    ).toBe(false);
  });
});

describe("recent-feedback review route grounding", () => {
  const reviewInput = Object.freeze({
    baseContent: content(),
    feedbackInputs: [
      { reasonText: "Candidates lacked ledger reconciliation work." },
      { reasonText: null },
    ],
  });

  it("keeps base companies and grounds query words in cited feedback", () => {
    expect(
      strategyFeedbackReviewProposalRoutesAreGrounded(
        reviewInput,
        content({ query: "Software Engineer payments ledger reconciliation" }),
      ),
    ).toBe(true);
  });

  it("never lets feedback add a cohort company the base does not name", () => {
    expect(
      strategyFeedbackReviewProposalRoutesAreGrounded(
        reviewInput,
        content({
          companyQuery: cohortQuery({
            companyNames: ["Northwind Ledger", "Tailspin Payments"],
          }),
        }),
      ),
    ).toBe(false);
  });
});
