import { describe, expect, it, vi } from "vitest";

import { createSourcingEnrichmentRepository } from "../src/sourcing-enrichment-repository.ts";

const runId = "77000000-0000-4000-8000-000000000040";
const eventId = "77000000-0000-4000-8000-000000000041";
const correlationId = "77000000-0000-4000-8000-000000000050";
const counts = {
  calling: 0,
  cancelled: 0,
  failed: 0,
  items: 2,
  loaded: 1,
  notFound: 0,
  pending: 1,
  redacted: 0,
  skipped: 0,
  stage2Registered: 1,
  stage2Unavailable: 0,
};

function executor(result: unknown) {
  return vi.fn(async () => [{ result }]);
}

function sql(execute: ReturnType<typeof executor>) {
  const [strings, ...values] = execute.mock.calls[0] as unknown as [
    TemplateStringsArray,
    ...unknown[],
  ];
  return { text: strings.join("?"), values };
}

describe("sourcing enrichment repository", () => {
  it("binds registration to the exact Run, outbox event and correlation", async () => {
    const execute = executor({
      completionRevision: 2,
      counts,
      outcome: "registered",
      schemaVersion: 1,
    });
    await expect(
      createSourcingEnrichmentRepository(
        execute,
      ).registerSourcingEnrichmentWork({
        correlationId,
        outboxEventId: eventId,
        sourcingRunId: runId,
      }),
    ).resolves.toMatchObject({ completionRevision: 2, outcome: "registered" });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining(
        "private.register_sourcing_enrichment_work(",
      ),
      values: [runId, eventId, correlationId],
    });
  });

  it("binds the post-signal automatic request to the exact Run", async () => {
    const execute = executor({ outcome: "not_ready", schemaVersion: 1 });
    await expect(
      createSourcingEnrichmentRepository(execute).requestSourcingRunEnrichment({
        correlationId,
        sourcingRunId: runId,
      }),
    ).resolves.toEqual({ outcome: "not_ready", schemaVersion: 1 });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining("private.request_sourcing_run_enrichment("),
      values: [runId, correlationId],
    });
    await expect(
      createSourcingEnrichmentRepository(
        executor({ outcome: "registered", schemaVersion: 1 }),
      ).requestSourcingRunEnrichment({ correlationId, sourcingRunId: runId }),
    ).rejects.toThrow("Invalid enrichment request response.");
  });

  it("binds admission with the GitHub gate as a boolean", async () => {
    const execute = executor({
      outcome: "wait",
      retryAfterMs: 4000,
      schemaVersion: 1,
    });
    await createSourcingEnrichmentRepository(
      execute,
    ).admitSourcingEnrichmentCall({
      correlationId,
      includeDevPlatform: false,
      sourcingRunId: runId,
    });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining("private.admit_sourcing_enrichment_call("),
      values: [runId, false, correlationId],
    });
  });

  it("refuses answers outside the closed contracts", async () => {
    await expect(
      createSourcingEnrichmentRepository(
        executor({ outcome: "calling", schemaVersion: 1 }),
      ).admitSourcingEnrichmentCall({
        correlationId,
        includeDevPlatform: true,
        sourcingRunId: runId,
      }),
    ).rejects.toThrow("Invalid enrichment admission response.");
    await expect(
      createSourcingEnrichmentRepository(
        executor({
          counts: { ...counts, items: 9 },
          outcome: "skipped",
          schemaVersion: 1,
        }),
      ).skipSourcingEnrichmentWork({ correlationId, sourcingRunId: runId }),
    ).rejects.toThrow("Invalid enrichment skip response.");
    await expect(
      createSourcingEnrichmentRepository(
        vi.fn(async () => []),
      ).recoverSourcingEnrichmentWork({ correlationId, maximumRuns: 25 }),
    ).rejects.toThrow("Invalid enrichment response.");
  });

  it("serializes settlement evidence as one JSON parameter", async () => {
    const execute = executor({ outcome: "already_settled", schemaVersion: 1 });
    const result = {
      creditsUsedMilli: null,
      devPlatformEvidence: null,
      dispatched: false,
      errorCode: "provider_not_configured" as const,
      matchStatus: null,
      outcome: "failed" as const,
      providerRequestId: null,
      responseChecksum: null,
      retryAfterMs: null,
      snapshotRecord: null,
    };
    await createSourcingEnrichmentRepository(
      execute,
    ).settleSourcingEnrichmentCall({
      attemptId: runId,
      claimToken: correlationId,
      result,
    });
    expect(sql(execute).values).toEqual([
      runId,
      correlationId,
      JSON.stringify(result),
    ]);
  });

  it("binds bounded recovery", async () => {
    const execute = executor({
      expiredCallingCount: 1,
      outcome: "recovered",
      runs: [],
      schemaVersion: 1,
    });
    await expect(
      createSourcingEnrichmentRepository(execute).recoverSourcingEnrichmentWork(
        {
          correlationId,
          maximumRuns: 25,
        },
      ),
    ).resolves.toMatchObject({ expiredCallingCount: 1 });
    expect(sql(execute).values).toEqual([25, correlationId]);
  });
});
