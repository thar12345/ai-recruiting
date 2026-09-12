import { describe, expect, it } from "vitest";

import {
  evaluateStrategyExpansionTrigger,
  validateStrategyExpansionProposal,
} from "../src/strategy-expansion.ts";

const checksum = "a".repeat(64);
const base = {
  criteria: {
    items: [
      {
        description: "Has led a recruiting operations function.",
        effect: "positive",
        hardConstraintFilterIds: [],
        id: "recruiting_leadership",
        label: "Recruiting leadership",
        magnitude: 3,
        ordinal: 0,
        weightLabel: "high",
      },
      {
        description: "Candidate must be in an approved country.",
        effect: "hard_exclude",
        hardConstraintFilterIds: ["country"],
        id: "approved_country",
        label: "Approved country",
        magnitude: null,
        ordinal: 1,
        weightLabel: null,
      },
    ],
    schemaVersion: 1,
  },
  filters: {
    hardConstraints: [
      {
        field: "person_country",
        id: "country",
        kind: "set",
        polarity: "include",
        values: ["Canada"],
      },
    ],
    root: {
      children: [
        {
          field: "current_title",
          id: "title",
          kind: "text",
          match: "phrase",
          polarity: "include",
          value: "Head of Talent",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 2,
  },
} as const;

const eligible = {
  countsChecksum: checksum,
  eligibleCount: 19,
  isLatestCompletion: true,
  medianEvidenceCoverage: 0.75,
  qualifiedCount: 19,
  runSource: "crust_search",
  scoringPendingCount: 0,
  scoringProcessingCount: 0,
  terminalStatus: "completed",
} as const;

const grounding = {
  aggregates: { qualifiedCount: 19 },
  baseContent: base,
  companyBrain: [{ key: "industry" }],
  roleBrain: [{ key: "target_title" }],
} as const;

function output(afterState: unknown, warnings: readonly unknown[] = []) {
  return {
    afterState,
    changedBlocks: ["filters"],
    reason: "Broaden the conventional title without changing safety policy.",
    schemaVersion: 1,
    sourceReferences: [
      { sourceKey: "qualifiedCount", sourceKind: "aggregate" },
      { sourceKey: "title", sourceKind: "strategy" },
    ],
    warnings,
  };
}

describe("strategy expansion trigger", () => {
  it("triggers for exactly 19 qualified candidates but not 20", () => {
    expect(evaluateStrategyExpansionTrigger(eligible)).toEqual({
      kind: "eligible",
      qualifiedCount: 19,
    });
    expect(
      evaluateStrategyExpansionTrigger({
        ...eligible,
        eligibleCount: 20,
        qualifiedCount: 20,
      }),
    ).toEqual({
      kind: "not_eligible",
      reason: "enough_qualified_candidates",
    });
  });

  it("never treats incomplete scoring or imports as expansion input", () => {
    expect(
      evaluateStrategyExpansionTrigger({ ...eligible, scoringPendingCount: 1 }),
    ).toEqual({ kind: "not_eligible", reason: "scoring_incomplete" });
    expect(
      evaluateStrategyExpansionTrigger({
        ...eligible,
        runSource: "candidate_csv",
      }),
    ).toEqual({ kind: "not_eligible", reason: "import_run" });
  });

  it("routes sparse and absent eligible evidence to manual review", () => {
    expect(
      evaluateStrategyExpansionTrigger({
        ...eligible,
        medianEvidenceCoverage: 0.4999,
      }),
    ).toEqual({
      kind: "evidence_limited",
      qualifiedCount: 19,
      reason: "coverage_below_minimum",
    });
    expect(
      evaluateStrategyExpansionTrigger({
        ...eligible,
        eligibleCount: 0,
        medianEvidenceCoverage: null,
        qualifiedCount: 0,
      }),
    ).toEqual({
      kind: "evidence_limited",
      qualifiedCount: 0,
      reason: "no_eligible_signal",
    });
  });
});

describe("strategy expansion proposal", () => {
  it("accepts a complete compiled after-state", () => {
    const after = JSON.parse(JSON.stringify(base)) as {
      filters: { root: { children: Array<{ value: string }> } };
    };
    after.filters.root.children[0]!.value = "Talent Lead";
    const result = validateStrategyExpansionProposal(grounding, output(after));
    expect(result.kind).toBe("proposed_change");
    if (result.kind === "proposed_change") {
      expect(result.firmConstraintChanged).toBe(false);
      expect(result.output.changedBlocks).toEqual(["filters"]);
    }
  });

  it("requires an explicit warning for a firm-constraint change", () => {
    const after = JSON.parse(JSON.stringify(base)) as {
      filters: { hardConstraints: Array<{ values: string[] }> };
    };
    after.filters.hardConstraints[0]!.values = ["Canada", "United States"];
    expect(validateStrategyExpansionProposal(grounding, output(after))).toEqual(
      {
        kind: "invalid",
        reason: "firm_constraint_warning_required",
      },
    );
    const warned = validateStrategyExpansionProposal(
      grounding,
      output(after, [
        {
          code: "firm_constraint_changed",
          message: "The firm country constraint would change.",
          requiresAcknowledgement: true,
        },
      ]),
    );
    expect(warned.kind).toBe("proposed_change");
  });

  it("refuses a partial or mislabeled after-state", () => {
    expect(
      validateStrategyExpansionProposal(
        grounding,
        output({ filters: base.filters }),
      ),
    ).toEqual({ kind: "invalid", reason: "after_state_invalid" });
    expect(
      validateStrategyExpansionProposal(grounding, {
        ...output(base),
        changedBlocks: ["criteria"],
      }),
    ).toEqual({ kind: "invalid", reason: "changed_blocks_invalid" });
  });

  it("classifies an unchanged complete after-state without inventing edits", () => {
    expect(
      validateStrategyExpansionProposal(grounding, {
        ...output(base),
        changedBlocks: [],
      }),
    ).toMatchObject({
      kind: "no_change",
      output: { changedBlocks: [] },
    });
  });

  it("keeps a Filters V3 base on V3 and refuses a Filters version change", () => {
    const baseV3 = {
      ...base,
      filters: { ...base.filters, schemaVersion: 3 },
    } as const;
    const groundingV3 = { ...grounding, baseContent: baseV3 };
    const after = JSON.parse(JSON.stringify(baseV3)) as {
      filters: { root: { children: Array<Record<string, unknown>> } };
    };
    after.filters.root.children = [
      {
        id: "current_job",
        kind: "same_employment",
        predicate: {
          children: [
            { ...base.filters.root.children[0], value: "Talent Lead" },
            {
              field: "current_seniority",
              id: "seniority",
              kind: "enum_set",
              values: ["Director"],
            },
          ],
          id: "current_job_predicate",
          kind: "all",
        },
        scope: "current",
      },
    ];
    expect(
      validateStrategyExpansionProposal(groundingV3, output(after)).kind,
    ).toBe("proposed_change");
    expect(
      validateStrategyExpansionProposal(groundingV3, output(base)),
    ).toEqual({ kind: "invalid", reason: "after_state_invalid" });
    expect(
      validateStrategyExpansionProposal(grounding, output(baseV3)),
    ).toEqual({ kind: "invalid", reason: "after_state_invalid" });
    expect(
      validateStrategyExpansionProposal(
        grounding,
        output({ ...after, filters: { ...after.filters, schemaVersion: 2 } }),
      ),
    ).toEqual({ kind: "invalid", reason: "after_state_invalid" });
  });

  it("rejects a source key that was not supplied in the pinned input", () => {
    expect(
      validateStrategyExpansionProposal(grounding, {
        ...output(base),
        changedBlocks: [],
        sourceReferences: [
          { sourceKey: "invented_fact", sourceKind: "role_brain" },
        ],
      }),
    ).toEqual({ kind: "invalid", reason: "sources_invalid" });
  });
});
