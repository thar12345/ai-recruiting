import {
  strategyCrustdataMappingContractId,
  strategyCrustdataMappingContractIdV2,
  strategyCrustdataMappingContractIdV3,
} from "@provena/contracts";
import { describe, expect, it, vi } from "vitest";

import {
  normalizeStrategyGenerationProviderOutput,
  requestStrategyGeneration,
  retryStrategyGeneration,
  runStrategyGeneration,
  strategyGenerationErrorIsRetryable,
  type ExactStrategyGenerationInput,
  type StrategyGenerationCommandStore,
  type StrategyGenerationStore,
  type StrategyGenerator,
} from "../src/index.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  aiRun: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000501",
  companyBrainVersion: "00000000-0000-4000-8000-000000000502",
  correlation: "00000000-0000-4000-8000-000000000801",
  idempotency: "00000000-0000-4000-8000-000000000802",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
  prompt: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000601",
  roleBrainVersion: "00000000-0000-4000-8000-000000000602",
  strategy: "00000000-0000-4000-8000-000000000701",
  version: "00000000-0000-4000-8000-000000000702",
});

const sourceChecksum = "a".repeat(64);
const generationOutput = Object.freeze({
  content: Object.freeze({
    criteria: Object.freeze({
      items: Object.freeze([
        Object.freeze({
          description: "Prioritize strong TypeScript experience.",
          effect: "positive" as const,
          hardConstraintFilterIds: Object.freeze([]),
          id: "typescript_depth",
          label: "TypeScript depth",
          magnitude: 3 as const,
          ordinal: 0,
          weightLabel: "high" as const,
        }),
      ]),
      schemaVersion: 1 as const,
    }),
    filters: Object.freeze({
      hardConstraints: Object.freeze([]),
      root: Object.freeze({
        children: Object.freeze([
          Object.freeze({
            field: "skill" as const,
            id: "must_have_typescript",
            kind: "text" as const,
            match: "phrase" as const,
            polarity: "include" as const,
            value: "TypeScript",
          }),
        ]),
        id: "root",
        kind: "all" as const,
      }),
      schemaVersion: 1 as const,
    }),
  }),
  grounding: Object.freeze({
    entries: Object.freeze([
      Object.freeze({
        block: "filters" as const,
        itemKey: "must_have_typescript",
        sources: Object.freeze([
          Object.freeze({
            contentChecksum: sourceChecksum,
            sourceKey: "role_source_001",
            sourceKind: "role_brain_item" as const,
          }),
        ]),
      }),
      Object.freeze({
        block: "criteria" as const,
        itemKey: "typescript_depth",
        sources: Object.freeze([
          Object.freeze({
            contentChecksum: sourceChecksum,
            sourceKey: "role_source_001",
            sourceKind: "role_brain_item" as const,
          }),
        ]),
      }),
    ]),
    schemaVersion: 1 as const,
  }),
  schemaVersion: 1 as const,
});

const generationOutputV2 = Object.freeze({
  ...generationOutput,
  content: Object.freeze({
    ...generationOutput.content,
    filters: Object.freeze({
      ...generationOutput.content.filters,
      schemaVersion: 2 as const,
    }),
  }),
});

const sensitiveInput: ExactStrategyGenerationInput = Object.freeze({
  asOfDate: "2026-09-03",
  company: Object.freeze({ id: ids.company, name: "Example" }),
  companyBrain: Object.freeze({
    coverage: Object.freeze({
      competitor: "unknown",
      selling_point: "unknown",
      stage_and_funding: "unknown",
      talent_source: "unknown",
      what_they_do: "supported",
    }),
    id: ids.companyBrain,
    items: Object.freeze([
      Object.freeze({
        contentChecksum: "b".repeat(64),
        coordinates: null,
        ordinal: 0,
        section: "what_they_do",
        sourceKey: "company_source_001",
        text: "Builds synthetic software.",
      }),
    ]),
    versionId: ids.companyBrainVersion,
    versionNumber: 1,
  }),
  prompt: Object.freeze({
    id: ids.prompt,
    model: "unavailable-until-p5",
    outputSchema: {},
    schemaHash: "c".repeat(64),
    schemaVersion: 1,
    template: "Use only the supplied Brain facts.",
  }),
  role: Object.freeze({ id: ids.role, title: "Software Engineer" }),
  roleBrain: Object.freeze({
    coverage: Object.freeze({
      anti_pattern: "not_covered",
      location_rule: "not_covered",
      must_have: "covered",
      nice_to_have: "not_covered",
      salary_band: "not_covered",
      selling_point: "not_covered",
      seniority: "not_covered",
      target_background: "not_covered",
      target_company: "not_covered",
    }),
    id: ids.roleBrain,
    items: Object.freeze([
      Object.freeze({
        contentChecksum: sourceChecksum,
        coordinates: null,
        ordinal: 0,
        section: "must_have",
        sourceKey: "role_source_001",
        text: "TypeScript is required.",
      }),
    ]),
    versionId: ids.roleBrainVersion,
    versionNumber: 1,
  }),
  schemaVersion: 1,
  strategy: Object.freeze({
    id: ids.strategy,
    mappingContractId: strategyCrustdataMappingContractId,
  }),
});

function store(): StrategyGenerationStore {
  return {
    claimStrategyGeneration: vi.fn().mockResolvedValue({
      claim: {
        aiRunId: ids.aiRun,
        executionAttemptNumber: 1,
        jobId: ids.job,
      },
      outcome: "claimed",
    }),
    completeStrategyGeneration: vi.fn().mockResolvedValue({
      criterionCount: 1,
      filterCount: 1,
      outcome: "created",
      sourceCount: 2,
      versionId: ids.version,
      versionNumber: 1,
    }),
    deadLetterStrategyGeneration: vi.fn(),
    failStrategyGeneration: vi.fn().mockResolvedValue({
      jobStatus: "failed",
      outcome: "failed",
    }),
    heartbeatStrategyGeneration: vi
      .fn()
      .mockResolvedValue({ outcome: "extended" }),
    loadStrategyGenerationInput: vi.fn().mockResolvedValue({
      input: sensitiveInput,
      outcome: "loaded",
    }),
    registerStrategyWorkflowRun: vi.fn(),
  };
}

const runCommand = Object.freeze({
  claimToken: "00000000-0000-4000-8000-000000000811",
  companyId: ids.company,
  correlationId: ids.correlation,
  jobId: ids.job,
  outboxEventId: ids.outbox,
  roleId: ids.role,
  workflowRunId: "run_synthetic",
});

function successfulGenerator(
  output: unknown = generationOutput,
): StrategyGenerator {
  return {
    generate: vi.fn().mockResolvedValue({
      inputTokenCount: 12,
      outcome: "succeeded",
      output,
      outputTokenCount: 24,
      providerResponseId: "response_synthetic",
      usageMeasurementStatus: "reported",
    }),
  };
}

describe("Strategy generation commands", () => {
  const command = Object.freeze({
    actorAuthUserId: ids.actorAuth,
    actorMemberId: ids.actorMember,
    correlationId: ids.correlation,
    expectedCompanyBrainVersionId: ids.companyBrainVersion,
    expectedRoleBrainVersionId: ids.roleBrainVersion,
    expectedStrategyLockVersion: 0,
    expectedStrategyVersionId: null,
    idempotencyKey: ids.idempotency,
    roleId: ids.role,
  });

  function commandStore(
    outcome: Awaited<
      ReturnType<StrategyGenerationCommandStore["requestStrategyGeneration"]>
    > = {
      attemptNumber: 1,
      companyId: ids.company,
      correlationId: ids.correlation,
      jobId: ids.job,
      outcome: "created",
      outboxEventId: ids.outbox,
      replayed: false,
      roleId: ids.role,
      strategyId: ids.strategy,
    },
  ): StrategyGenerationCommandStore {
    return {
      requestStrategyGeneration: vi.fn().mockResolvedValue(outcome),
      retryStrategyGeneration: vi.fn().mockResolvedValue(outcome),
    };
  }

  it("returns exact durable intent identifiers", async () => {
    await expect(
      requestStrategyGeneration(commandStore(), command),
    ).resolves.toEqual({
      generation: {
        attemptNumber: 1,
        companyId: ids.company,
        correlationId: ids.correlation,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        roleId: ids.role,
        strategyId: ids.strategy,
        wasReplayed: false,
      },
      ok: true,
    });
  });

  it("maps a prerequisite failure without durable identifiers", async () => {
    const port = commandStore({
      attemptNumber: null,
      companyId: null,
      correlationId: null,
      jobId: null,
      outcome: "company_brain_unavailable",
      outboxEventId: null,
      replayed: false,
      roleId: null,
      strategyId: null,
    });
    await expect(requestStrategyGeneration(port, command)).resolves.toEqual({
      error: {
        code: "strategy_generation_company_brain_unavailable",
        kind: "unavailable",
      },
      ok: false,
    });
  });

  it("requests regeneration from the exact current version and maps a current refusal", async () => {
    const regeneration = Object.freeze({
      ...command,
      expectedStrategyLockVersion: 3,
      expectedStrategyVersionId: "00000000-0000-4000-8000-000000000799",
    });
    const created = commandStore();
    await expect(
      requestStrategyGeneration(created, regeneration),
    ).resolves.toMatchObject({ ok: true });
    expect(created.requestStrategyGeneration).toHaveBeenCalledWith(
      regeneration,
    );

    const current = commandStore({
      attemptNumber: null,
      companyId: null,
      correlationId: null,
      jobId: null,
      outcome: "strategy_current",
      outboxEventId: null,
      replayed: false,
      roleId: null,
      strategyId: null,
    });
    await expect(
      requestStrategyGeneration(current, regeneration),
    ).resolves.toEqual({
      error: { code: "strategy_generation_strategy_current", kind: "conflict" },
      ok: false,
    });
  });

  it("passes the exact terminal predecessor to retry", async () => {
    const port = commandStore();
    await retryStrategyGeneration(port, {
      ...command,
      expectedStrategySnapshotChecksum: null,
      terminalJobId: ids.job,
    });
    expect(port.retryStrategyGeneration).toHaveBeenCalledWith({
      ...command,
      expectedStrategySnapshotChecksum: null,
      terminalJobId: ids.job,
    });
  });

  it("rejects a retry whose version and snapshot checksum are not paired", async () => {
    const port = commandStore();
    await retryStrategyGeneration(port, {
      ...command,
      expectedStrategySnapshotChecksum: "a".repeat(64),
      terminalJobId: ids.job,
    });
    expect(port.retryStrategyGeneration).not.toHaveBeenCalled();
  });

  it("rejects malformed identities before persistence", async () => {
    const port = commandStore();
    await requestStrategyGeneration(port, { ...command, roleId: "invalid" });
    expect(port.requestStrategyGeneration).not.toHaveBeenCalled();
  });
});

describe("Strategy generation worker", () => {
  it("normalizes the immutable V2 generation output only for the V2 mapping", () => {
    expect(
      normalizeStrategyGenerationProviderOutput(
        generationOutputV2,
        strategyCrustdataMappingContractIdV2,
      ),
    ).toMatchObject({
      ok: true,
      value: { content: { filters: { schemaVersion: 2 } } },
    });
    expect(
      normalizeStrategyGenerationProviderOutput(generationOutputV2),
    ).toEqual({
      errorCode: "strategy_filters_invalid",
      ok: false,
    });
  });

  it("normalizes V3 vocabulary only for the V3 mapping", () => {
    const generationOutputV3 = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        filters: {
          ...generationOutput.content.filters,
          root: {
            ...generationOutput.content.filters.root,
            children: [
              {
                comparison: "gte",
                field: "years_of_experience",
                id: "experience_floor",
                kind: "integer_bound",
                value: 5,
              },
              ...generationOutput.content.filters.root.children,
            ],
          },
          schemaVersion: 3,
        },
      },
      grounding: {
        ...generationOutput.grounding,
        entries: [
          {
            block: "filters",
            itemKey: "experience_floor",
            sources: generationOutput.grounding.entries[0]!.sources,
          },
          ...generationOutput.grounding.entries,
        ],
      },
    };
    expect(
      normalizeStrategyGenerationProviderOutput(
        generationOutputV3,
        strategyCrustdataMappingContractIdV3,
      ),
    ).toMatchObject({
      ok: true,
      value: { content: { filters: { schemaVersion: 3 } } },
    });
    for (const [output, mapping] of [
      [generationOutputV3, strategyCrustdataMappingContractIdV2],
      [generationOutputV2, strategyCrustdataMappingContractIdV3],
    ] as const) {
      expect(
        normalizeStrategyGenerationProviderOutput(output, mapping).ok,
      ).toBe(false);
    }
  });

  it("classifies rejected output without retaining provider content", () => {
    const wrongOrdinal = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        criteria: {
          ...generationOutput.content.criteria,
          items: generationOutput.content.criteria.items.map((item) => ({
            ...item,
            ordinal: 1,
          })),
        },
      },
    };
    const incompleteGrounding = {
      ...generationOutput,
      grounding: {
        ...generationOutput.grounding,
        entries: generationOutput.grounding.entries.slice(1),
      },
    };

    expect(normalizeStrategyGenerationProviderOutput(wrongOrdinal)).toEqual({
      errorCode: "strategy_criteria_invalid",
      ok: false,
    });
    expect(
      normalizeStrategyGenerationProviderOutput(incompleteGrounding),
    ).toEqual({
      errorCode: "strategy_grounding_invalid",
      ok: false,
    });
  });

  it("validates, grounds, heartbeats, and completes one exact result", async () => {
    const database = store();
    const generator = successfulGenerator();
    const result = await runStrategyGeneration(database, generator, runCommand);
    expect(result).toEqual({
      criterionCount: 1,
      filterCount: 1,
      jobId: ids.job,
      outcome: "completed",
      sourceCount: 2,
      validationErrorCode: null,
      versionId: ids.version,
      versionNumber: 1,
      warningCodes: [],
    });
    expect(database.loadStrategyGenerationInput).toHaveBeenCalledWith({
      claimToken: runCommand.claimToken,
      jobId: ids.job,
    });
    expect(database.heartbeatStrategyGeneration).toHaveBeenCalledBefore(
      vi.mocked(database.completeStrategyGeneration),
    );
    expect(database.completeStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        contentChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
        groundingChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
      }),
    );
    expect(JSON.stringify(result)).not.toContain("TypeScript");
  });

  it("fails a claimed input the loader refuses with its closed cause and no provider call", async () => {
    const database = store();
    vi.mocked(database.loadStrategyGenerationInput).mockResolvedValue({
      outcome: "input_invalid",
    });
    const generator = successfulGenerator();

    const result = await runStrategyGeneration(database, generator, runCommand);

    expect(result).toMatchObject({
      jobId: ids.job,
      outcome: "failed",
      validationErrorCode: null,
      versionId: null,
    });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(database.failStrategyGeneration).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        aiRunId: ids.aiRun,
        claimToken: runCommand.claimToken,
        errorCode: "strategy_input_invalid",
        jobId: ids.job,
        retryable: false,
        usageMeasurementStatus: "unknown",
        validationErrorCode: null,
      }),
    );
    expect(strategyGenerationErrorIsRetryable("strategy_input_invalid")).toBe(
      false,
    );
    expect(database.completeStrategyGeneration).not.toHaveBeenCalled();
  });

  it("rejects an unknown evidence alias before completion", async () => {
    const database = store();
    const invalid = {
      ...generationOutput,
      grounding: {
        ...generationOutput.grounding,
        entries: generationOutput.grounding.entries.map((entry) => ({
          ...entry,
          sources: entry.sources.map((source) => ({
            ...source,
            sourceKey: "fabricated_source",
          })),
        })),
      },
    };
    const result = await runStrategyGeneration(
      database,
      successfulGenerator(invalid),
      runCommand,
    );
    expect(result.outcome).toBe("failed");
    expect(result.validationErrorCode).toBe("strategy_source_manifest_invalid");
    expect(database.failStrategyGeneration).toHaveBeenCalledWith({
      aiRunId: ids.aiRun,
      claimToken: runCommand.claimToken,
      errorCode: "strategy_sources_invalid",
      inputTokenCount: 12,
      jobId: ids.job,
      outputTokenCount: 24,
      providerResponseId: "response_synthetic",
      retryable: false,
      usageMeasurementStatus: "reported",
      validationErrorCode: "strategy_source_manifest_invalid",
    });
    expect(
      JSON.stringify(vi.mocked(database.failStrategyGeneration).mock.calls),
    ).not.toContain("fabricated_source");
    expect(database.completeStrategyGeneration).not.toHaveBeenCalled();
  });

  it("requires every Role Brain anti-pattern in a penalty or hard exclusion", async () => {
    const database = store();
    vi.mocked(database.loadStrategyGenerationInput).mockResolvedValue({
      input: {
        ...sensitiveInput,
        roleBrain: {
          ...sensitiveInput.roleBrain,
          coverage: {
            ...sensitiveInput.roleBrain.coverage,
            anti_pattern: "covered",
          },
          items: [
            ...sensitiveInput.roleBrain.items,
            {
              contentChecksum: "d".repeat(64),
              coordinates: null,
              ordinal: 0,
              section: "anti_pattern",
              sourceKey: "role_source_002",
              text: "Avoid candidates without outbound ownership.",
            },
          ],
        },
      },
      outcome: "loaded",
    });

    const result = await runStrategyGeneration(
      database,
      successfulGenerator(),
      runCommand,
    );

    expect(result.outcome).toBe("failed");
    expect(result.validationErrorCode).toBe(
      "strategy_anti_pattern_coverage_invalid",
    );
    expect(database.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "strategy_sources_invalid",
        retryable: false,
      }),
    );
    expect(database.completeStrategyGeneration).not.toHaveBeenCalled();
  });

  it("keeps an unbounded covered location rule as a visible warning, not a rejection", async () => {
    const locationSource = Object.freeze({
      contentChecksum: "e".repeat(64),
      coordinates: null,
      ordinal: 0,
      section: "location_rule" as const,
      sourceKey: "role_source_003",
      text: "Candidates must live in the United States.",
    });
    const locatedInput: ExactStrategyGenerationInput = {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        coverage: {
          ...sensitiveInput.roleBrain.coverage,
          location_rule: "covered",
        },
        items: [...sensitiveInput.roleBrain.items, locationSource],
      },
    };
    const unbounded = store();
    vi.mocked(unbounded.loadStrategyGenerationInput).mockResolvedValue({
      input: locatedInput,
      outcome: "loaded",
    });
    const warned = await runStrategyGeneration(
      unbounded,
      successfulGenerator(),
      runCommand,
    );
    expect(warned).toMatchObject({
      outcome: "completed",
      validationErrorCode: null,
      warningCodes: ["strategy_location_rule_uncovered"],
    });
    expect(unbounded.completeStrategyGeneration).toHaveBeenCalledOnce();
    expect(unbounded.failStrategyGeneration).not.toHaveBeenCalled();

    const bounded = store();
    vi.mocked(bounded.loadStrategyGenerationInput).mockResolvedValue({
      input: locatedInput,
      outcome: "loaded",
    });
    const boundedOutput = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        filters: {
          ...generationOutput.content.filters,
          root: {
            ...generationOutput.content.filters.root,
            children: [
              ...generationOutput.content.filters.root.children,
              {
                field: "person_country" as const,
                id: "united_states",
                kind: "set" as const,
                polarity: "include" as const,
                values: ["United States"],
              },
            ],
          },
        },
      },
      grounding: {
        ...generationOutput.grounding,
        entries: [
          ...generationOutput.grounding.entries,
          {
            block: "filters" as const,
            itemKey: "united_states",
            sources: [
              {
                contentChecksum: locationSource.contentChecksum,
                sourceKey: locationSource.sourceKey,
                sourceKind: "role_brain_item" as const,
              },
            ],
          },
        ],
      },
    };
    const clean = await runStrategyGeneration(
      bounded,
      successfulGenerator(boundedOutput),
      runCommand,
    );
    expect(clean).toMatchObject({ outcome: "completed", warningCodes: [] });
  });

  it("derives criterion ordinals and source metadata from canonical input", async () => {
    const database = store();
    const output = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        criteria: {
          ...generationOutput.content.criteria,
          items: generationOutput.content.criteria.items.map((item) => ({
            ...item,
            ordinal: 12,
          })),
        },
      },
      grounding: {
        ...generationOutput.grounding,
        entries: generationOutput.grounding.entries.map((entry) => ({
          ...entry,
          sources: entry.sources.map((source) => ({
            ...source,
            contentChecksum: "f".repeat(64),
            sourceKind: "company_brain_item" as const,
          })),
        })),
      },
    };

    const result = await runStrategyGeneration(
      database,
      successfulGenerator(output),
      runCommand,
    );

    expect(result.outcome).toBe("completed");
    expect(database.completeStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        output: expect.objectContaining({
          content: expect.objectContaining({
            criteria: expect.objectContaining({
              items: [expect.objectContaining({ ordinal: 0 })],
            }),
          }),
          grounding: expect.objectContaining({
            entries: expect.arrayContaining([
              expect.objectContaining({
                sources: [
                  expect.objectContaining({
                    contentChecksum: sourceChecksum,
                    sourceKind: "role_brain_item",
                  }),
                ],
              }),
            ]),
          }),
        }),
      }),
    );
  });

  it("accepts coordinates only from the exact Brain source grounded to that leaf", async () => {
    const database = store();
    vi.mocked(database.loadStrategyGenerationInput).mockResolvedValue({
      input: {
        ...sensitiveInput,
        roleBrain: {
          ...sensitiveInput.roleBrain,
          items: [
            {
              ...sensitiveInput.roleBrain.items[0]!,
              coordinates: { latitude: 43.6532, longitude: -79.3832 },
            },
          ],
        },
      },
      outcome: "loaded",
    });
    const output = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        filters: {
          ...generationOutput.content.filters,
          root: {
            ...generationOutput.content.filters.root,
            children: [
              {
                center: {
                  kind: "coordinates" as const,
                  latitude: 43.6532,
                  longitude: -79.3832,
                },
                field: "person_location" as const,
                id: "toronto_radius",
                kind: "radius" as const,
                radiusKm: 50,
                relation: "within" as const,
              },
            ],
          },
        },
      },
      grounding: {
        ...generationOutput.grounding,
        entries: generationOutput.grounding.entries.map((entry) =>
          entry.block === "filters"
            ? { ...entry, itemKey: "toronto_radius" }
            : entry,
        ),
      },
    };
    await expect(
      runStrategyGeneration(database, successfulGenerator(output), runCommand),
    ).resolves.toMatchObject({ outcome: "completed" });
    expect(database.completeStrategyGeneration).toHaveBeenCalledOnce();
  });

  it("rejects a coordinate whose own grounding lacks the exact Brain pair", async () => {
    const database = store();
    const output = {
      ...generationOutput,
      content: {
        ...generationOutput.content,
        filters: {
          ...generationOutput.content.filters,
          root: {
            ...generationOutput.content.filters.root,
            children: [
              {
                center: {
                  kind: "coordinates" as const,
                  latitude: 43.6532,
                  longitude: -79.3832,
                },
                field: "person_location" as const,
                id: "toronto_radius",
                kind: "radius" as const,
                radiusKm: 50,
                relation: "within" as const,
              },
            ],
          },
        },
      },
      grounding: {
        ...generationOutput.grounding,
        entries: generationOutput.grounding.entries.map((entry) =>
          entry.block === "filters"
            ? { ...entry, itemKey: "toronto_radius" }
            : entry,
        ),
      },
    };
    const result = await runStrategyGeneration(
      database,
      successfulGenerator(output),
      runCommand,
    );
    expect(result.validationErrorCode).toBe(
      "strategy_coordinate_evidence_invalid",
    );
    expect(database.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "strategy_sources_invalid",
        retryable: false,
      }),
    );
    expect(database.completeStrategyGeneration).not.toHaveBeenCalled();
  });

  it("turns out-of-range provider usage into a content-free safe failure", async () => {
    const database = store();
    await runStrategyGeneration(
      database,
      {
        generate: vi.fn().mockResolvedValue({
          inputTokenCount: 100_000_001,
          outcome: "succeeded",
          output: { privateContent: "must-not-cross-persistence-boundary" },
          outputTokenCount: 1,
          providerResponseId: "response_synthetic",
          usageMeasurementStatus: "reported",
        }),
      },
      runCommand,
    );
    expect(database.failStrategyGeneration).toHaveBeenCalledWith({
      aiRunId: ids.aiRun,
      claimToken: runCommand.claimToken,
      errorCode: "provider_unknown_failure",
      inputTokenCount: 0,
      jobId: ids.job,
      outputTokenCount: 0,
      providerResponseId: null,
      retryable: false,
      usageMeasurementStatus: "unknown",
      validationErrorCode: null,
    });
    expect(
      JSON.stringify(vi.mocked(database.failStrategyGeneration).mock.calls),
    ).not.toContain("must-not-cross-persistence-boundary");
  });

  it("persists retryable provider failure without sensitive content", async () => {
    const database = store();
    vi.mocked(database.failStrategyGeneration).mockResolvedValue({
      jobStatus: "pending",
      outcome: "retry_scheduled",
    });
    const result = await runStrategyGeneration(
      database,
      {
        generate: vi.fn().mockResolvedValue({
          errorCode: "provider_timeout",
          inputTokenCount: 0,
          outcome: "failed",
          outputTokenCount: 0,
          providerResponseId: null,
          usageMeasurementStatus: "unknown",
        }),
      },
      runCommand,
    );
    expect(result.outcome).toBe("retryable_failure");
    expect(JSON.stringify(result)).not.toContain("Brain");
  });

  it("turns an unexpected provider exception into a terminal safe failure", async () => {
    const database = store();
    await runStrategyGeneration(
      database,
      { generate: vi.fn().mockRejectedValue(new Error("private response")) },
      runCommand,
    );
    expect(database.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "provider_unknown_failure",
        providerResponseId: null,
        retryable: false,
      }),
    );
  });

  it("does not let an adapter make a non-retryable refusal retryable", async () => {
    const database = store();
    await runStrategyGeneration(
      database,
      {
        generate: vi.fn().mockResolvedValue({
          errorCode: "provider_refused",
          inputTokenCount: 0,
          outcome: "failed",
          outputTokenCount: 0,
          providerResponseId: null,
          retryable: true,
          usageMeasurementStatus: "unknown",
        }),
      } as never,
      runCommand,
    );
    expect(database.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "provider_unknown_failure",
        retryable: false,
      }),
    );
  });

  it("owns the complete retry classification including input bounds", () => {
    expect(strategyGenerationErrorIsRetryable("provider_timeout")).toBe(true);
    expect(strategyGenerationErrorIsRetryable("provider_rate_limited")).toBe(
      true,
    );
    expect(strategyGenerationErrorIsRetryable("provider_unavailable")).toBe(
      true,
    );
    expect(strategyGenerationErrorIsRetryable("provider_refused")).toBe(false);
    expect(strategyGenerationErrorIsRetryable("input_too_large")).toBe(false);
  });

  it("does not call the generator for a stale claim", async () => {
    const database = store();
    vi.mocked(database.claimStrategyGeneration).mockResolvedValue({
      errorCode: "stale_input",
      outcome: "stale_input",
      versionId: null,
    });
    const generator = successfulGenerator();
    await expect(
      runStrategyGeneration(database, generator, runCommand),
    ).resolves.toMatchObject({ outcome: "stale" });
    expect(generator.generate).not.toHaveBeenCalled();
  });

  it("fails closed before provider execution when loaded aggregate scope drifts", async () => {
    const database = store();
    vi.mocked(database.loadStrategyGenerationInput).mockResolvedValue({
      input: {
        ...sensitiveInput,
        role: {
          ...sensitiveInput.role,
          id: "00000000-0000-4000-8000-000000000399",
        },
      },
      outcome: "loaded",
    });
    const generator = successfulGenerator();
    await expect(
      runStrategyGeneration(database, generator, runCommand),
    ).resolves.toMatchObject({ outcome: "failed" });
    expect(generator.generate).not.toHaveBeenCalled();
    expect(database.failStrategyGeneration).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "strategy_sources_invalid",
        retryable: false,
      }),
    );
  });
});
