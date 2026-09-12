import { describe, expect, it } from "vitest";

import { validateStrategyFeedbackReviewProposal } from "../src/strategy-feedback-review.ts";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const base = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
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
          id: "title",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "VP Engineering",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 2,
  },
} as const;
const feedbackInputs = [
  {
    feedbackEventId: id(1),
    kind: "cpl_rejection" as const,
    occurredAt: "2026-09-09T12:00:00.000Z",
    reasonCode: "title_too_narrow",
    reasonText: "The equivalent title route is too narrow.",
    structuredFeedback: { schemaVersion: 1 },
  },
];

describe("Strategy feedback review proposal", () => {
  it("accepts a complete compiler-ready change grounded in the exact corpus", () => {
    const after = {
      ...base,
      filters: {
        ...base.filters,
        root: {
          ...base.filters.root,
          children: [
            {
              ...base.filters.root.children[0],
              value: "Engineering leader",
            },
          ],
        },
      },
    };
    expect(
      validateStrategyFeedbackReviewProposal(
        { baseContent: base, feedbackInputs },
        {
          afterState: after,
          changedBlocks: ["filters"],
          reason: "Broaden the equivalent title route based on the rejection.",
          schemaVersion: 1,
          sourceFeedbackEventIds: [id(1)],
          warnings: [],
        },
      ),
    ).toMatchObject({ kind: "strategy_changed" });
  });

  it("keeps a Filters V3 base on V3 and refuses a Filters version change", () => {
    const baseV3 = {
      ...base,
      filters: { ...base.filters, schemaVersion: 3 },
    } as const;
    const changed = (schemaVersion: 2 | 3) => ({
      ...base,
      filters: {
        ...base.filters,
        root: {
          ...base.filters.root,
          children: [
            {
              id: "current_job",
              kind: "same_employment",
              predicate: {
                children: [
                  {
                    ...base.filters.root.children[0],
                    value: "Engineering leader",
                  },
                  {
                    field: "current_function",
                    id: "function",
                    kind: "enum_set",
                    values: ["Engineering"],
                  },
                ],
                id: "current_job_predicate",
                kind: "all",
              },
              scope: "current",
            },
          ],
        },
        schemaVersion,
      },
    });
    const proposal = (afterState: unknown) => ({
      afterState,
      changedBlocks: ["filters"],
      reason: "Correlate the engineering function with the leader title.",
      schemaVersion: 1,
      sourceFeedbackEventIds: [id(1)],
      warnings: [],
    });
    expect(
      validateStrategyFeedbackReviewProposal(
        { baseContent: baseV3, feedbackInputs },
        proposal(changed(3)),
      ),
    ).toMatchObject({ kind: "strategy_changed" });
    for (const [baseContent, afterState] of [
      [baseV3, base],
      [base, baseV3],
      [base, changed(2)],
    ] as const) {
      expect(
        validateStrategyFeedbackReviewProposal(
          { baseContent, feedbackInputs },
          proposal(afterState),
        ),
      ).toMatchObject({ kind: "invalid" });
    }
  });

  it("rejects a citation outside the persisted input set", () => {
    expect(
      validateStrategyFeedbackReviewProposal(
        { baseContent: base, feedbackInputs },
        {
          afterState: base,
          changedBlocks: [],
          reason: "Keep the reviewed Strategy unchanged.",
          schemaVersion: 1,
          sourceFeedbackEventIds: [id(2)],
          warnings: [],
        },
      ),
    ).toEqual({ kind: "invalid", reason: "sources_invalid" });
  });

  it("requires an explicit acknowledgement warning for firm constraints", () => {
    const after = {
      ...base,
      criteria: {
        ...base.criteria,
        items: [
          ...base.criteria.items,
          {
            description: "Exclude internship-level titles from this search.",
            effect: "hard_exclude" as const,
            hardConstraintFilterIds: ["hard_intern"],
            id: "exclude_intern",
            label: "Exclude interns",
            magnitude: null,
            ordinal: 1,
            weightLabel: null,
          },
        ],
      },
      filters: {
        ...base.filters,
        hardConstraints: [
          {
            field: "current_title" as const,
            id: "hard_intern",
            kind: "text" as const,
            match: "phrase" as const,
            polarity: "exclude" as const,
            value: "Intern",
          },
        ],
      },
    };
    expect(
      validateStrategyFeedbackReviewProposal(
        { baseContent: base, feedbackInputs },
        {
          afterState: after,
          changedBlocks: ["filters", "criteria"],
          reason: "Add the firm title constraint from reviewed feedback.",
          schemaVersion: 1,
          sourceFeedbackEventIds: [id(1)],
          warnings: [],
        },
      ),
    ).toEqual({
      kind: "invalid",
      reason: "firm_constraint_warning_required",
    });
  });
});
