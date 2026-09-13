import { createHash } from "node:crypto";

import {
  strategyGenerationMappingContractId,
  strategyPromptTemplateMaximumCodePoints,
} from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createStrategyGenerationRepository,
  type StrategyGenerationQueryExecutor,
} from "../src/strategy-generation-repository.js";

const ids = Object.freeze({
  aiRun: "00000000-0000-4000-8000-000000000901",
  brainCompany: "00000000-0000-4000-8000-000000000501",
  brainCompanyVersion: "00000000-0000-4000-8000-000000000502",
  brainRole: "00000000-0000-4000-8000-000000000601",
  brainRoleVersion: "00000000-0000-4000-8000-000000000602",
  claim: "00000000-0000-4000-8000-000000000811",
  company: "00000000-0000-4000-8000-000000000401",
  correlation: "00000000-0000-4000-8000-000000000801",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
  prompt: "00000000-0000-4000-8000-000000000805",
  role: "00000000-0000-4000-8000-000000000301",
  strategy: "00000000-0000-4000-8000-000000000701",
  version: "00000000-0000-4000-8000-000000000702",
});

function contentChecksum(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const sensitiveInput = Object.freeze({
  asOfDate: "2026-09-03",
  company: { id: ids.company, name: "Example" },
  companyBrain: {
    coverage: {
      competitor: "unknown",
      selling_point: "unknown",
      stage_and_funding: "unknown",
      talent_source: "unknown",
      what_they_do: "supported",
    },
    id: ids.brainCompany,
    items: [
      {
        contentChecksum:
          "7478d294d41d469e086bc7583b4a6a6df27743d858bfe6dae3d399f2ebdd9928",
        coordinates: null,
        ordinal: 0,
        section: "what_they_do",
        sourceKey: "company_source_001",
        text: "Builds synthetic software.",
      },
    ],
    versionId: ids.brainCompanyVersion,
    versionNumber: 1,
  },
  prompt: {
    id: ids.prompt,
    model: "unavailable-until-p5",
    outputSchema: {},
    schemaHash: "c".repeat(64),
    schemaVersion: 1,
    template: "Use only the supplied Brain facts.",
  },
  role: { id: ids.role, title: "Software Engineer" },
  roleBrain: {
    coverage: {
      anti_pattern: "not_covered",
      location_rule: "not_covered",
      must_have: "covered",
      nice_to_have: "not_covered",
      salary_band: "not_covered",
      selling_point: "not_covered",
      seniority: "not_covered",
      target_background: "not_covered",
      target_company: "not_covered",
    },
    id: ids.brainRole,
    items: [
      {
        contentChecksum:
          "1a72cdcde5679c7ccb021283af8633eda2e5ff53509733115725bddf0e338f57",
        coordinates: null,
        ordinal: 0,
        section: "must_have",
        sourceKey: "role_source_001",
        text: "TypeScript is required.",
      },
    ],
    versionId: ids.brainRoleVersion,
    versionNumber: 1,
  },
  schemaVersion: 1,
  strategy: {
    id: ids.strategy,
    mappingContractId: strategyGenerationMappingContractId,
  },
});

function sensitiveLoadRow(inputJson: unknown) {
  return Object.freeze({
    capabilityContext: null,
    capabilityContextChecksum: null,
    inputJson,
    outcome: "loaded",
  });
}

describe("Strategy generation worker repository", () => {
  it("maps an exact content-free claim", async () => {
    const execute = vi.fn<StrategyGenerationQueryExecutor>().mockResolvedValue([
      {
        aiRunId: ids.aiRun,
        errorCode: null,
        executionAttemptNumber: 1,
        jobId: ids.job,
        outcome: "claimed",
        terminalStatus: null,
        versionId: null,
      },
    ]);
    await expect(
      createStrategyGenerationRepository(execute).claimStrategyGeneration({
        claimToken: ids.claim,
        correlationId: ids.correlation,
        jobId: ids.job,
        leaseSeconds: 120,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).resolves.toEqual({
      claim: {
        aiRunId: ids.aiRun,
        executionAttemptNumber: 1,
        jobId: ids.job,
      },
      outcome: "claimed",
    });
    const sql = execute.mock.calls[0]?.[0].join("?");
    expect(sql).toContain("private.claim_strategy_generation");
    expect(sql).toContain("?::pg_catalog.int4");
  });

  it("rejects a claim returned for a different job", async () => {
    const execute = vi.fn<StrategyGenerationQueryExecutor>().mockResolvedValue([
      {
        aiRunId: ids.aiRun,
        errorCode: null,
        executionAttemptNumber: 1,
        jobId: "00000000-0000-4000-8000-000000000899",
        outcome: "claimed",
        terminalStatus: null,
        versionId: null,
      },
    ]);
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        execute,
        () => error,
      ).claimStrategyGeneration({
        claimToken: ids.claim,
        correlationId: ids.correlation,
        jobId: ids.job,
        leaseSeconds: 120,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).rejects.toBe(error);
  });

  it("rejects an impossible busy claim tuple", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([
          {
            aiRunId: null,
            errorCode: "provider_timeout",
            executionAttemptNumber: null,
            jobId: ids.job,
            outcome: "busy",
            terminalStatus: "succeeded",
            versionId: null,
          },
        ]),
        () => error,
      ).claimStrategyGeneration({
        claimToken: ids.claim,
        correlationId: ids.correlation,
        jobId: ids.job,
        leaseSeconds: 120,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).rejects.toBe(error);
  });

  it("strictly maps private input with opaque source aliases", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([sensitiveLoadRow(sensitiveInput)]);
    const loaded = await createStrategyGenerationRepository(
      execute,
    ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job });
    expect(loaded).toMatchObject({
      input: {
        companyBrain: {
          items: [{ sourceKey: "company_source_001" }],
        },
        roleBrain: { items: [{ sourceKey: "role_source_001" }] },
      },
      outcome: "loaded",
    });
  });

  it.each([
    {
      ...sensitiveInput,
      extra: "unsafe",
    },
    {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        items: [
          {
            ...sensitiveInput.roleBrain.items[0],
            sourceKey: `role_brain_item:${ids.brainRole}`,
          },
        ],
      },
    },
    {
      ...sensitiveInput,
      companyBrain: {
        ...sensitiveInput.companyBrain,
        coverage: { ...sensitiveInput.companyBrain.coverage, extra: "unknown" },
      },
    },
    { ...sensitiveInput, asOfDate: "2026-02-30" },
    {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        items: [
          {
            ...sensitiveInput.roleBrain.items[0],
            text: "Checksum does not match this text.",
          },
        ],
      },
    },
    {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        items: [
          {
            ...sensitiveInput.roleBrain.items[0],
            coordinates: {
              extra: "unsafe",
              latitude: 43.6532,
              longitude: -79.3832,
            },
          },
        ],
      },
    },
    {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        coverage: {
          ...sensitiveInput.roleBrain.coverage,
          must_have: "not_covered",
        },
      },
    },
    {
      ...sensitiveInput,
      companyBrain: {
        ...sensitiveInput.companyBrain,
        coverage: {
          ...sensitiveInput.companyBrain.coverage,
          competitor: "supported",
        },
      },
    },
    {
      ...sensitiveInput,
      companyBrain: {
        ...sensitiveInput.companyBrain,
        items: [
          sensitiveInput.companyBrain.items[0],
          {
            contentChecksum: contentChecksum("Builds more synthetic software."),
            coordinates: null,
            ordinal: 1,
            section: "what_they_do",
            sourceKey: "company_source_002",
            text: "Builds more synthetic software.",
          },
        ],
      },
    },
  ])(
    "refuses malformed or identifier-bearing private input %# as a closed outcome",
    async (inputJson) => {
      await expect(
        createStrategyGenerationRepository(
          vi.fn().mockResolvedValue([sensitiveLoadRow(inputJson)]),
        ).loadStrategyGenerationInput({
          claimToken: ids.claim,
          jobId: ids.job,
        }),
      ).resolves.toEqual({ outcome: "input_invalid" });
    },
  );

  it("loads a prompt template up to the shared bound and refuses one code point more", async () => {
    const load = (template: string) =>
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([
          sensitiveLoadRow({
            ...sensitiveInput,
            prompt: { ...sensitiveInput.prompt, template },
          }),
        ]),
      ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job });

    // Generation v15 is 51,040 characters, over the former 50,000 bound.
    await expect(load("r".repeat(51_040))).resolves.toMatchObject({
      outcome: "loaded",
    });
    await expect(
      load("😀".repeat(strategyPromptTemplateMaximumCodePoints)),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      load("r".repeat(strategyPromptTemplateMaximumCodePoints + 1)),
    ).resolves.toEqual({ outcome: "input_invalid" });
    await expect(load(" Use only the supplied Brain facts.")).resolves.toEqual({
      outcome: "input_invalid",
    });
  });

  it("keeps a malformed load row a database error rather than an input refusal", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi
          .fn()
          .mockResolvedValue([
            { ...sensitiveLoadRow(sensitiveInput), extra: "unsafe" },
          ]),
        () => error,
      ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job }),
    ).rejects.toBe(error);
  });

  it("accepts authoritative Unicode and Role evidence boundaries", async () => {
    const companyText = "😀".repeat(1_000);
    const roleText = "r".repeat(5_000);
    const inputJson = {
      ...sensitiveInput,
      companyBrain: {
        ...sensitiveInput.companyBrain,
        items: [
          {
            ...sensitiveInput.companyBrain.items[0],
            contentChecksum: contentChecksum(companyText),
            text: companyText,
          },
        ],
      },
      roleBrain: {
        ...sensitiveInput.roleBrain,
        items: [
          {
            ...sensitiveInput.roleBrain.items[0],
            contentChecksum: contentChecksum(roleText),
            text: roleText,
          },
        ],
      },
    };
    const loaded = await createStrategyGenerationRepository(
      vi.fn().mockResolvedValue([sensitiveLoadRow(inputJson)]),
    ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job });
    expect(loaded).toMatchObject({ outcome: "loaded" });
  });

  it("accepts the authoritative 450-item Role Brain boundary", async () => {
    const sections = [
      "must_have",
      "nice_to_have",
      "anti_pattern",
      "target_company",
      "target_background",
      "salary_band",
      "location_rule",
      "seniority",
      "selling_point",
    ] as const;
    const items = sections.flatMap((section, sectionIndex) =>
      Array.from({ length: 50 }, (_, ordinal) => {
        const index = sectionIndex * 50 + ordinal;
        const text = `Role evidence ${index + 1}`;
        return {
          contentChecksum: contentChecksum(text),
          coordinates: null,
          ordinal,
          section,
          sourceKey: `role_source_${String(index + 1).padStart(3, "0")}`,
          text,
        };
      }),
    );
    const inputJson = {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        coverage: Object.fromEntries(
          sections.map((section) => [section, "covered"]),
        ),
        items,
      },
    };
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([sensitiveLoadRow(inputJson)]),
      ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job }),
    ).resolves.toMatchObject({ outcome: "loaded" });
  });

  it("refuses Role evidence beyond its authoritative text bound", async () => {
    const text = "r".repeat(5_001);
    const inputJson = {
      ...sensitiveInput,
      roleBrain: {
        ...sensitiveInput.roleBrain,
        items: [
          {
            ...sensitiveInput.roleBrain.items[0],
            contentChecksum: contentChecksum(text),
            text,
          },
        ],
      },
    };
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([sensitiveLoadRow(inputJson)]),
      ).loadStrategyGenerationInput({ claimToken: ids.claim, jobId: ids.job }),
    ).resolves.toEqual({ outcome: "input_invalid" });
  });

  it("passes validated output and hashes through one completion function", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        criterionCount: 1,
        filterCount: 1,
        outcome: "created",
        sourceCount: 2,
        versionId: ids.version,
        versionNumber: 1,
      },
    ]);
    await expect(
      createStrategyGenerationRepository(execute).completeStrategyGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        contentChecksum: "d".repeat(64),
        groundingChecksum: "e".repeat(64),
        inputTokenCount: 10,
        jobId: ids.job,
        output: {} as never,
        outputTokenCount: 20,
        providerResponseId: "response_synthetic",
        usageMeasurementStatus: "reported",
      }),
    ).resolves.toMatchObject({ outcome: "created", versionId: ids.version });
    const sql = execute.mock.calls[0]?.[0].join("?");
    expect(sql).toContain("private.complete_strategy_generation");
    expect(sql).toContain("?::pg_catalog.jsonb");
  });

  it("rejects token usage outside the persisted integer ABI", async () => {
    const execute = vi.fn();
    await expect(
      createStrategyGenerationRepository(execute).completeStrategyGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        contentChecksum: "d".repeat(64),
        groundingChecksum: "e".repeat(64),
        inputTokenCount: 100_000_001,
        jobId: ids.job,
        output: {} as never,
        outputTokenCount: 1,
        providerResponseId: "response_synthetic",
        usageMeasurementStatus: "reported",
      }),
    ).rejects.toThrow("Strategy generation database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });

  it("rejects non-successful completion rows carrying success counts", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([
          {
            criterionCount: 1,
            filterCount: 1,
            outcome: "stale_input",
            sourceCount: 2,
            versionId: null,
            versionNumber: null,
          },
        ]),
        () => error,
      ).completeStrategyGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        contentChecksum: "d".repeat(64),
        groundingChecksum: "e".repeat(64),
        inputTokenCount: 10,
        jobId: ids.job,
        output: {} as never,
        outputTokenCount: 20,
        providerResponseId: "response_synthetic",
        usageMeasurementStatus: "reported",
      }),
    ).rejects.toBe(error);
  });

  it("uses catalog-native types for a controlled provider failure", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { jobStatus: "pending", outcome: "retry_scheduled" },
      ]);
    await expect(
      createStrategyGenerationRepository(execute).failStrategyGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        errorCode: "provider_timeout",
        inputTokenCount: 0,
        jobId: ids.job,
        outputTokenCount: 0,
        providerResponseId: null,
        retryable: true,
        usageMeasurementStatus: "unknown",
      }),
    ).resolves.toEqual({ jobStatus: "pending", outcome: "retry_scheduled" });
    const sql = execute.mock.calls[0]?.[0].join("?");
    expect(sql).toContain("?::pg_catalog.bool");
    expect(sql).toContain("?::pg_catalog.int4");
  });

  it("rejects a failure outcome paired with the wrong job status", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi
          .fn()
          .mockResolvedValue([
            { jobStatus: "failed", outcome: "retry_scheduled" },
          ]),
        () => error,
      ).failStrategyGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        errorCode: "provider_timeout",
        inputTokenCount: 0,
        jobId: ids.job,
        outputTokenCount: 0,
        providerResponseId: null,
        retryable: true,
        usageMeasurementStatus: "unknown",
      }),
    ).rejects.toBe(error);
  });

  it("maps bounded recovery rows", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "requeued_expired",
      },
    ]);
    await expect(
      createStrategyGenerationRepository(execute).recoverStrategyWork(25),
    ).resolves.toEqual([
      {
        jobId: ids.job,
        outboxEventId: ids.outbox,
        outcome: "requeued_expired",
      },
    ]);
  });

  it("rejects duplicate recovery rows for one job", async () => {
    const row = {
      jobId: ids.job,
      outboxEventId: ids.outbox,
      outcome: "requeued_expired",
    };
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([row, row]),
        () => error,
      ).recoverStrategyWork(25),
    ).rejects.toBe(error);
  });

  it.each([
    { outboxEventId: null, outcome: "dispatch_dead_lettered" },
    { outboxEventId: ids.outbox, outcome: "dead_lettered" },
  ])("rejects an impossible recovery tuple %#", async (recovery) => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([{ jobId: ids.job, ...recovery }]),
        () => error,
      ).recoverStrategyWork(25),
    ).rejects.toBe(error);
  });

  it("requires correlation on workflow registration", async () => {
    const execute = vi
      .fn()
      .mockResolvedValue([
        { jobStatus: "processing", outcome: "registered", versionId: null },
      ]);
    await createStrategyGenerationRepository(
      execute,
    ).registerStrategyWorkflowRun({
      correlationId: ids.correlation,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      workflowRunId: "run_synthetic",
    });
    expect(execute.mock.calls[0]?.slice(1)).toContain(ids.correlation);
  });

  it("rejects an impossible successful registration tuple", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyGenerationRepository(
        vi.fn().mockResolvedValue([
          {
            jobStatus: "succeeded",
            outcome: "registered",
            versionId: ids.version,
          },
        ]),
        () => error,
      ).registerStrategyWorkflowRun({
        correlationId: ids.correlation,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).rejects.toBe(error);
  });
});
