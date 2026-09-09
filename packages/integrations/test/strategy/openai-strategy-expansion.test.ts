import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { strategyExpansionProviderOutputJsonSchema } from "@provena/contracts";

import { createOpenAIStrategyExpansionAgentFromSender } from "../../src/strategy/openai-strategy-expansion.ts";
import { openAIResponse } from "./openai-support.ts";

const baseContent = {
  criteria: {
    items: [
      {
        description: "Has led developer platform work.",
        effect: "positive" as const,
        hardConstraintFilterIds: [],
        id: "platform",
        label: "Platform leadership",
        magnitude: 3 as const,
        ordinal: 0,
        weightLabel: "high" as const,
      },
    ],
    schemaVersion: 1 as const,
  },
  filters: {
    hardConstraints: [],
    root: {
      children: [
        {
          field: "current_title" as const,
          id: "title",
          kind: "text" as const,
          match: "phrase" as const,
          polarity: "include" as const,
          value: "VP Engineering",
        },
      ],
      id: "root",
      kind: "all" as const,
    },
    schemaVersion: 2 as const,
  },
};

const output = {
  afterState: {
    ...baseContent,
    filters: {
      ...baseContent.filters,
      root: {
        ...baseContent.filters.root,
        children: [
          {
            ...baseContent.filters.root.children[0],
            value: "Engineering leader",
          },
        ],
      },
    },
  },
  changedBlocks: ["filters" as const],
  reason: "Broaden one supported title route.",
  schemaVersion: 1 as const,
  sourceReferences: [{ sourceKey: "title", sourceKind: "role_brain" as const }],
  warnings: [],
};

const input = {
  aggregates: {
    eligibleCount: 19,
    excludedDuplicateCount: 2,
    excludedIdentityConflictCount: 1,
    excludedRecentContactCount: 3,
    excludedSuppressedCount: 4,
    medianEvidenceCoverage: 0.8,
    qualifiedCount: 19,
    returnedCount: 40,
    tier1Count: 9,
    tier2Count: 10,
    tier3Count: 0,
  },
  baseContent,
  companyBrain: [{ key: "industry", value: "Software" }],
  completionRevisionId: "00000000-0000-4000-8000-000000000001",
  countsChecksum: "a".repeat(64),
  proposalId: "00000000-0000-4000-8000-000000000002",
  roleBrain: [{ key: "title", value: "VP Engineering" }],
  roleId: "00000000-0000-4000-8000-000000000003",
  strategyVersionId: "00000000-0000-4000-8000-000000000004",
};

describe("OpenAI Strategy expansion adapter", () => {
  it("sends one strict tool-free foreground request with no storage", async () => {
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(output)),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(sender).generate(input, {
        maximumOutputTokens: 4_000,
        model: "gpt-5.6-terra",
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toEqual({
      output,
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 0, inputTokens: 31, outputTokens: 47 },
    });
    expect(sender.create).toHaveBeenCalledOnce();
    expect(sender.create).toHaveBeenCalledWith(
      expect.objectContaining({
        background: false,
        input: expect.any(String),
        store: false,
        stream: false,
        text: {
          format: {
            name: "strategy_expansion_v1",
            schema: strategyExpansionProviderOutputJsonSchema,
            strict: true,
            type: "json_schema",
          },
        },
        tool_choice: "none",
        tools: [],
      }),
      { maxRetries: 0, signal: expect.any(AbortSignal), timeout: 30_000 },
    );
    expect(JSON.parse(sender.create.mock.calls[0]![0].input)).toEqual(input);
  });

  it("maps malformed output and provider detail to closed safe failures", async () => {
    await expect(
      createOpenAIStrategyExpansionAgentFromSender({
        create: vi
          .fn()
          .mockResolvedValue(openAIResponse({ changedBlocks: [] })),
      }).generate(input, {
        maximumOutputTokens: 4_000,
        model: "gpt-5.6-terra",
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toEqual({ errorCode: "invalid_output", status: "failed" });
    const result = await createOpenAIStrategyExpansionAgentFromSender({
      create: vi.fn().mockRejectedValue("private provider detail"),
    }).generate(input, {
      maximumOutputTokens: 4_000,
      model: "gpt-5.6-terra",
      promptTemplate: "Return one complete bounded after-state.",
      timeoutMilliseconds: 30_000,
    });
    expect(result).toEqual({
      errorCode: "unknown_provider_failure",
      status: "failed",
    });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
  });
});
