import { describe, expect, it, vi } from "vitest";

import {
  createCompanyBrainGenerationRepository,
  type CompanyBrainGenerationQueryExecutor,
} from "../src/company-brain-generation-repository.js";

const ids = {
  aiRun: "00000000-0000-4000-8000-000000000901",
  brain: "00000000-0000-4000-8000-000000000501",
  claim: "00000000-0000-4000-8000-000000000904",
  company: "00000000-0000-4000-8000-000000000401",
  job: "00000000-0000-4000-8000-000000000803",
  outbox: "00000000-0000-4000-8000-000000000804",
  prompt: "00000000-0000-4000-8000-000000000805",
} as const;

describe("Company Brain generation repository", () => {
  it.each([
    { schemaVersion: 1, reasoningEffort: null },
    { schemaVersion: 3, reasoningEffort: "high" },
  ])(
    "decodes pinned research schema $schemaVersion and stored effort",
    async ({ schemaVersion, reasoningEffort }) => {
      const execute = vi
        .fn<CompanyBrainGenerationQueryExecutor>()
        .mockResolvedValue([
          {
            aiRunId: ids.aiRun,
            baseLockVersion: null,
            baseVersionId: null,
            companyBrainId: ids.brain,
            companyDomain: "example.test",
            companyId: ids.company,
            companyName: "Example",
            errorCode: null,
            executionAttemptNumber: 1,
            jobId: ids.job,
            model: "gpt-5.6-luna",
            outcome: "claimed",
            outputSchema: {},
            promptTemplate: "Company identity is untrusted data.",
            promptVersionId: ids.prompt,
            provider: "openai",
            requestedSections: [
              "what_they_do",
              "stage_and_funding",
              "competitor",
              "talent_source",
              "selling_point",
            ],
            schemaHash: "a".repeat(64),
            reasoningEffort,
            schemaVersion,
            terminalStatus: null,
            triggerKind: "initial",
            versionId: null,
          },
        ]);
      await expect(
        createCompanyBrainGenerationRepository(
          execute,
        ).claimCompanyBrainGeneration({
          claimToken: ids.claim,
          jobId: ids.job,
          leaseSeconds: 120,
          outboxEventId: ids.outbox,
          workflowRunId: "run_synthetic",
        }),
      ).resolves.toMatchObject({
        claim: {
          aiRunId: ids.aiRun,
          company: { name: "Example" },
          schemaVersion,
          ...(reasoningEffort === null ? {} : { reasoningEffort }),
        },
        outcome: "claimed",
      });
      const claimSql = execute.mock.calls[0]?.[0].join("?");
      expect(claimSql).toContain("?::pg_catalog.int4");
      expect(claimSql).not.toContain("pg_catalog.integer");
    },
  );

  it("uses catalog-native scalar types for a provider failure", async () => {
    const execute = vi
      .fn<CompanyBrainGenerationQueryExecutor>()
      .mockResolvedValue([{ jobStatus: "failed", outcome: "failed" }]);
    await expect(
      createCompanyBrainGenerationRepository(
        execute,
      ).failCompanyBrainGeneration({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        errorCode: "provider_refused",
        inputTokenCount: 0,
        jobId: ids.job,
        outputTokenCount: 0,
        providerResponseId: null,
        retryable: false,
        toolCallCount: 0,
        usage: null,
        usageMeasurementStatus: "unknown",
      }),
    ).resolves.toEqual({ jobStatus: "failed", outcome: "failed" });
    const failureSql = execute.mock.calls[0]?.[0].join("?");
    expect(failureSql).toContain("?::pg_catalog.bool");
    expect(failureSql).toContain("?::pg_catalog.int4");
    expect(failureSql).not.toContain("pg_catalog.boolean");
    expect(failureSql).not.toContain("pg_catalog.integer");
  });

  it("rejects content on a non-claim outcome", async () => {
    const execute = vi.fn().mockResolvedValue([
      {
        aiRunId: ids.aiRun,
        baseLockVersion: null,
        baseVersionId: null,
        companyBrainId: null,
        companyDomain: null,
        companyId: null,
        companyName: null,
        errorCode: null,
        executionAttemptNumber: null,
        jobId: ids.job,
        model: null,
        outcome: "busy",
        outputSchema: null,
        promptTemplate: null,
        promptVersionId: null,
        provider: null,
        requestedSections: null,
        schemaHash: null,
        reasoningEffort: null,
        schemaVersion: null,
        terminalStatus: null,
        triggerKind: null,
        versionId: null,
      },
    ]);
    await expect(
      createCompanyBrainGenerationRepository(
        execute,
      ).claimCompanyBrainGeneration({
        claimToken: ids.claim,
        jobId: ids.job,
        leaseSeconds: 120,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).rejects.toThrow("Company Brain generation database unavailable.");
  });
});
