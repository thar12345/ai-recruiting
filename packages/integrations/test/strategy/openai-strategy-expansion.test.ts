import { APIUserAbortError } from "openai";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  strategyExpansionOpenAIJsonSchema,
  strategyExpansionOpenAIJsonSchemaV3,
  strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
  strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes,
  strategyExpansionOpenAIJsonSchemaV3Routes,
} from "../../src/strategy/openai-strategy-schemas.ts";

import { createOpenAIStrategyExpansionAgentFromSender } from "../../src/strategy/openai-strategy-expansion.ts";
import { openAIResponse } from "./openai-support.ts";

// Canonical schema hashes pinned by expansion prompt rows V2, V3 and V4.
const expansionSchemaHashV2 =
  "0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec";
const expansionSchemaHashV3 =
  "d93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582";
const expansionSchemaHashV3Routes =
  "60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5";
const expansionSchemaHashV3CohortRoutes =
  "388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637";
const expansionSchemaHashV3CompactCohortRoutes =
  "e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb";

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
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toEqual({
      output,
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 1, inputTokens: 31, outputTokens: 47 },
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
            schema: strategyExpansionOpenAIJsonSchema,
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

  it("selects the Filters V3 schema for a V3 base and refuses a version change", async () => {
    const metadata = {
      maximumOutputTokens: 4_000,
      model: "gpt-5.6-terra",
      promptSchemaHash: expansionSchemaHashV3,
      promptTemplate: "Return one complete bounded after-state.",
      timeoutMilliseconds: 30_000,
    };
    const inputV3 = {
      ...input,
      baseContent: {
        ...baseContent,
        filters: { ...baseContent.filters, schemaVersion: 3 as const },
      },
    };
    const outputV3 = {
      ...output,
      afterState: {
        ...output.afterState,
        filters: { ...output.afterState.filters, schemaVersion: 3 as const },
      },
    };
    const sender = {
      create: vi.fn().mockResolvedValue(openAIResponse(outputV3)),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(sender).generate(
        inputV3,
        metadata,
      ),
    ).resolves.toMatchObject({ output: outputV3, status: "succeeded" });
    expect(sender.create.mock.calls[0]![0].text?.format).toEqual({
      name: "strategy_expansion_filters_v3",
      schema: strategyExpansionOpenAIJsonSchemaV3,
      strict: true,
      type: "json_schema",
    });
    await expect(
      createOpenAIStrategyExpansionAgentFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse(output)),
      }).generate(inputV3, metadata),
    ).resolves.toMatchObject({
      errorCode: "invalid_output",
      status: "failed",
    });
    await expect(
      createOpenAIStrategyExpansionAgentFromSender({
        create: vi.fn().mockResolvedValue(openAIResponse(outputV3)),
      }).generate(input, {
        ...metadata,
        promptSchemaHash: expansionSchemaHashV2,
      }),
    ).resolves.toMatchObject({
      errorCode: "invalid_output",
      status: "failed",
    });
  });

  it("sends the route-aware schema only for the pinned V4 prompt and drops a null route list", async () => {
    const inputV3 = {
      ...input,
      baseContent: {
        ...baseContent,
        filters: { ...baseContent.filters, schemaVersion: 3 as const },
      },
    };
    const outputV3 = {
      ...output,
      afterState: {
        ...output.afterState,
        filters: { ...output.afterState.filters, schemaVersion: 3 as const },
      },
    };
    const metadata = {
      maximumOutputTokens: 4_000,
      model: "gpt-5-mini",
      promptSchemaHash: expansionSchemaHashV3Routes,
      promptTemplate: "Return one complete bounded after-state.",
      timeoutMilliseconds: 30_000,
    };
    const sender = {
      create: vi.fn().mockResolvedValue(
        openAIResponse({
          ...outputV3,
          afterState: {
            ...outputV3.afterState,
            filters: { ...outputV3.afterState.filters, routes: null },
          },
        }),
      ),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(sender).generate(
        inputV3,
        metadata,
      ),
    ).resolves.toMatchObject({ output: outputV3, status: "succeeded" });
    expect(sender.create.mock.calls[0]![0].text?.format).toEqual({
      name: "strategy_expansion_filters_v3_routes",
      schema: strategyExpansionOpenAIJsonSchemaV3Routes,
      strict: true,
      type: "json_schema",
    });

    // A null route list only means "no named routes" under the V4 schema.
    await expect(
      createOpenAIStrategyExpansionAgentFromSender({
        create: vi.fn().mockResolvedValue(
          openAIResponse({
            ...outputV3,
            afterState: {
              ...outputV3.afterState,
              filters: { ...outputV3.afterState.filters, routes: null },
            },
          }),
        ),
      }).generate(inputV3, {
        ...metadata,
        promptSchemaHash: expansionSchemaHashV3,
      }),
    ).resolves.toMatchObject({ errorCode: "invalid_output", status: "failed" });

    for (const [base, promptSchemaHash] of [
      [inputV3, expansionSchemaHashV2],
      [input, expansionSchemaHashV3Routes],
      [inputV3, "e".repeat(64)],
    ] as const) {
      const create = vi.fn();
      await expect(
        createOpenAIStrategyExpansionAgentFromSender({ create }).generate(
          base,
          { ...metadata, promptSchemaHash },
        ),
      ).resolves.toMatchObject({
        errorCode: "configuration_unavailable",
        status: "failed",
      });
      expect(create).not.toHaveBeenCalled();
    }
  });

  it("sends the company-first schema only for the pinned V5 prompt", async () => {
    const inputV3 = {
      ...input,
      baseContent: {
        ...baseContent,
        filters: { ...baseContent.filters, schemaVersion: 3 as const },
      },
    };
    const outputV3 = {
      ...output,
      afterState: {
        ...output.afterState,
        filters: { ...output.afterState.filters, schemaVersion: 3 as const },
      },
    };
    const sender = {
      create: vi.fn().mockResolvedValue(
        openAIResponse({
          ...outputV3,
          afterState: {
            ...outputV3.afterState,
            filters: { ...outputV3.afterState.filters, routes: null },
          },
        }),
      ),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(sender).generate(inputV3, {
        maximumOutputTokens: 4_000,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV3CohortRoutes,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toMatchObject({ output: outputV3, status: "succeeded" });
    expect(sender.create.mock.calls[0]![0].text?.format).toEqual({
      name: "strategy_expansion_filters_v3_cohort_routes",
      schema: strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
      strict: true,
      type: "json_schema",
    });

    const create = vi.fn();
    await expect(
      createOpenAIStrategyExpansionAgentFromSender({ create }).generate(input, {
        maximumOutputTokens: 4_000,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV3CohortRoutes,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toMatchObject({
      errorCode: "configuration_unavailable",
      status: "failed",
    });
    expect(create).not.toHaveBeenCalled();
  });

  it("sends the compact schema and reviewed V2 limits only for the pinned V6 prompt", async () => {
    const inputV3 = {
      ...input,
      baseContent: {
        ...baseContent,
        filters: { ...baseContent.filters, schemaVersion: 3 as const },
      },
    };
    const changedFilters = {
      ...output.afterState.filters,
      schemaVersion: 3 as const,
    };
    const sender = {
      create: vi.fn().mockResolvedValue(
        openAIResponse({
          ...output,
          afterState: {
            criteria: null,
            filters: { ...changedFilters, routes: null },
          },
        }),
      ),
    };
    const metadata = {
      maximumOutputTokens: 16_000,
      model: "gpt-5-mini",
      promptSchemaHash: expansionSchemaHashV3CompactCohortRoutes,
      promptTemplate: "Return only the changed blocks.",
      timeoutMilliseconds: 150_000,
    };
    // An unchanged block is restored from the exact base before validation.
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(sender).generate(
        inputV3,
        metadata,
      ),
    ).resolves.toMatchObject({
      output: {
        afterState: {
          criteria: inputV3.baseContent.criteria,
          filters: changedFilters,
        },
      },
      status: "succeeded",
    });
    expect(sender.create).toHaveBeenCalledWith(
      expect.objectContaining({
        max_output_tokens: 16_000,
        reasoning: { effort: "low" },
        store: false,
        text: {
          format: {
            name: "strategy_expansion_filters_v3_compact_cohort_routes",
            schema: strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes,
            strict: true,
            type: "json_schema",
          },
        },
      }),
      { maxRetries: 0, signal: expect.any(AbortSignal), timeout: 150_000 },
    );

    const noChange = {
      create: vi.fn().mockResolvedValue(
        openAIResponse({
          ...output,
          afterState: { criteria: null, filters: null },
          changedBlocks: [],
        }),
      ),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(noChange).generate(
        inputV3,
        metadata,
      ),
    ).resolves.toMatchObject({
      output: { afterState: inputV3.baseContent, changedBlocks: [] },
      status: "succeeded",
    });

    // Every unreviewed cap and deadline pairing is refused before a call.
    const create = vi.fn();
    for (const limits of [
      { maximumOutputTokens: 16_000, timeoutMilliseconds: 30_000 },
      { maximumOutputTokens: 4_000, timeoutMilliseconds: 150_000 },
      { maximumOutputTokens: 16_000, timeoutMilliseconds: 240_000 },
    ]) {
      await expect(
        createOpenAIStrategyExpansionAgentFromSender({ create }).generate(
          inputV3,
          { ...metadata, ...limits },
        ),
      ).resolves.toMatchObject({
        errorCode: "configuration_unavailable",
        status: "failed",
      });
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("maps a deadline abort and an output-cap stop to the timeout failure", async () => {
    const aborted = {
      create: vi.fn().mockRejectedValue(new APIUserAbortError()),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(aborted).generate(input, {
        maximumOutputTokens: 4_000,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toMatchObject({ errorCode: "timeout", status: "failed" });
    const capped = {
      create: vi.fn().mockResolvedValue({
        ...openAIResponse(output),
        incomplete_details: { reason: "max_output_tokens" },
        status: "incomplete",
      }),
    };
    await expect(
      createOpenAIStrategyExpansionAgentFromSender(capped).generate(input, {
        maximumOutputTokens: 4_000,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toMatchObject({ errorCode: "timeout", status: "failed" });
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
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "Return one complete bounded after-state.",
        timeoutMilliseconds: 30_000,
      }),
    ).resolves.toEqual({
      errorCode: "invalid_output",
      status: "failed",
      usage: { estimatedCostMilliUsd: 1, inputTokens: 31, outputTokens: 47 },
    });
    const result = await createOpenAIStrategyExpansionAgentFromSender({
      create: vi.fn().mockRejectedValue("private provider detail"),
    }).generate(input, {
      maximumOutputTokens: 4_000,
      model: "gpt-5.6-terra",
      promptSchemaHash: expansionSchemaHashV2,
      promptTemplate: "Return one complete bounded after-state.",
      timeoutMilliseconds: 30_000,
    });
    expect(result).toEqual({
      errorCode: "unknown_provider_failure",
      status: "failed",
      usage: null,
    });
    expect(JSON.stringify(result)).not.toContain("private provider detail");
  });
  it("preserves unknown usage on valid output and billed usage on a refusal", async () => {
    const settings = {
      maximumOutputTokens: 4000,
      model: "gpt-5-mini",
      promptSchemaHash: expansionSchemaHashV2,
      promptTemplate: "Return one grounded bounded result.",
      timeoutMilliseconds: 30000,
    };
    const missing = await createOpenAIStrategyExpansionAgentFromSender({
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(output, { usage: undefined })),
    }).generate(input, settings);
    expect(missing).toMatchObject({ status: "succeeded", usage: null });
    const refused = await createOpenAIStrategyExpansionAgentFromSender({
      create: vi
        .fn()
        .mockResolvedValue(openAIResponse(output, { status: "incomplete" })),
    }).generate(input, settings);
    expect(refused).toMatchObject({
      status: "failed",
      usage: { inputTokens: 31, outputTokens: 47, estimatedCostMilliUsd: 1 },
    });
  });
  it("refuses an unbounded envelope or changed output limit before a provider call", async () => {
    const create = vi.fn();
    const adapter = createOpenAIStrategyExpansionAgentFromSender({ create });
    await expect(
      adapter.generate(input, {
        maximumOutputTokens: 4001,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "Bounded result",
        timeoutMilliseconds: 30000,
      }),
    ).resolves.toMatchObject({
      status: "failed",
      errorCode: "configuration_unavailable",
    });
    await expect(
      adapter.generate(input, {
        maximumOutputTokens: 4000,
        model: "gpt-5-mini",
        promptSchemaHash: expansionSchemaHashV2,
        promptTemplate: "x".repeat(128000),
        timeoutMilliseconds: 30000,
      }),
    ).resolves.toMatchObject({
      status: "failed",
      errorCode: "configuration_unavailable",
    });
    expect(create).not.toHaveBeenCalled();
  });
});
