import { describe, expect, it } from "vitest";

import {
  confirmStrategyExpansionSchema,
  requestStrategyExpansionSchema,
  strategyExpansionProviderOutputSchema,
} from "../src/strategy-expansion.ts";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;
const content = {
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
          value: "Engineering leader",
        },
      ],
      id: "root",
      kind: "all",
    },
    schemaVersion: 2,
  },
};

describe("Strategy expansion contracts", () => {
  it("accepts one strict complete after-state and rejects hidden keys", () => {
    const output = {
      afterState: content,
      changedBlocks: ["filters"],
      reason: "Broaden one reviewed title route.",
      schemaVersion: 1,
      sourceReferences: [{ sourceKey: "title", sourceKind: "role_brain" }],
      warnings: [],
    };
    expect(
      strategyExpansionProviderOutputSchema.safeParse(output).success,
    ).toBe(true);
    expect(
      strategyExpansionProviderOutputSchema.safeParse({ ...output, people: [] })
        .success,
    ).toBe(false);
  });

  it("accepts a Filters V3 after-state and refuses V3 vocabulary under V2", () => {
    const contentV3 = {
      ...content,
      filters: {
        ...content.filters,
        root: {
          ...content.filters.root,
          children: [
            {
              id: "current_job",
              kind: "same_employment",
              predicate: {
                children: [
                  content.filters.root.children[0],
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
          ],
        },
        schemaVersion: 3,
      },
    };
    const output = {
      afterState: contentV3,
      changedBlocks: ["filters"],
      reason: "Correlate the reviewed seniority with the title route.",
      schemaVersion: 1,
      sourceReferences: [{ sourceKey: "title", sourceKind: "role_brain" }],
      warnings: [],
    };
    expect(
      strategyExpansionProviderOutputSchema.safeParse(output).success,
    ).toBe(true);
    expect(
      strategyExpansionProviderOutputSchema.safeParse({
        ...output,
        afterState: {
          ...contentV3,
          filters: { ...contentV3.filters, schemaVersion: 2 },
        },
      }).success,
    ).toBe(false);
  });

  it("pins request and confirmation to the completion checksum and base lock", () => {
    const shared = {
      baseStrategyVersionId: id(1),
      completionRevisionId: id(2),
      correlationId: id(3),
      countsChecksum: "a".repeat(64),
      idempotencyKey: id(4),
      roleId: id(5),
      strategyRootLockVersion: 7,
    };
    expect(
      requestStrategyExpansionSchema.safeParse({
        ...shared,
        sourcingRunId: id(6),
      }).success,
    ).toBe(true);
    expect(
      confirmStrategyExpansionSchema.safeParse({
        ...shared,
        afterState: content,
        memberReason: "I reviewed the complete expansion.",
        proposalChecksum: "b".repeat(64),
        proposalId: id(7),
        warningAcknowledged: false,
      }).success,
    ).toBe(true);
    expect(
      requestStrategyExpansionSchema.safeParse({
        ...shared,
        countsChecksum: "not-a-checksum",
        sourcingRunId: id(6),
      }).success,
    ).toBe(false);
  });
});
