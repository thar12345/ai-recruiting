import { describe, expect, it, vi } from "vitest";

import {
  createCompanyEventsIngestRepository,
  createCompanyEventsRepository,
} from "../src/company-events-repository.ts";
import {
  createEmployerFactsRepository,
  createSourcingRunEmployerFactsReadRepository,
} from "../src/employer-facts-repository.ts";

const runId = "78000000-0000-4000-8000-000000000040";
const correlationId = "78000000-0000-4000-8000-000000000050";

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

describe("employer facts repository", () => {
  it("binds the worker recovery scan and parses its closed answer", async () => {
    const answer = {
      expiredCallingCount: 0,
      outcome: "recovered",
      runs: [],
      schemaVersion: 1,
      stalledCount: 0,
    };
    const execute = executor(answer);
    await expect(
      createEmployerFactsRepository(execute).recoverSourcingEmployerFacts({
        correlationId,
        maximumRuns: 3,
      }),
    ).resolves.toEqual(answer);
    expect(sql(execute)).toEqual({
      text: expect.stringContaining("private.recover_sourcing_employer_facts("),
      values: [3, correlationId],
    });
    await expect(
      createEmployerFactsRepository(
        executor({ ...answer, outcome: "dispatched" }),
      ).recoverSourcingEmployerFacts({ correlationId, maximumRuns: 3 }),
    ).rejects.toThrow("Invalid employer facts recovery response.");
  });

  it("binds the exact worker admission and parses its closed answer", async () => {
    const execute = executor({
      outcome: "wait",
      retryAfterMs: 2000,
      schemaVersion: 1,
    });
    await expect(
      createEmployerFactsRepository(execute).admitEmployerFactCall({
        correlationId,
        expectedGeneration: 1,
        sourcingRunId: runId,
      }),
    ).resolves.toEqual({
      outcome: "wait",
      retryAfterMs: 2000,
      schemaVersion: 1,
    });
    expect(sql(execute)).toEqual({
      text: expect.stringContaining("private.admit_employer_fact_call("),
      values: [runId, 1, correlationId],
    });
  });

  it("refuses a database answer outside the contract", async () => {
    await expect(
      createEmployerFactsRepository(
        executor({ outcome: "calling", schemaVersion: 1 }),
      ).admitEmployerFactCall({
        correlationId,
        expectedGeneration: 1,
        sourcingRunId: runId,
      }),
    ).rejects.toThrow("Invalid employer facts admission response.");
    await expect(
      createSourcingRunEmployerFactsReadRepository(
        vi.fn(async () => []),
      ).loadSourcingRunEmployerFactsSummary({
        actorAuthUserId: correlationId,
        actorMemberId: correlationId,
        roleId: runId,
      }),
    ).rejects.toThrow("Invalid employer facts response.");
  });

  it("serializes settlement evidence as one JSON parameter", async () => {
    const execute = executor({ outcome: "already_settled", schemaVersion: 1 });
    const result = {
      creditsUsedMilli: null,
      dispatched: false,
      errorCode: "provider_not_configured" as const,
      observations: [],
      outcome: "failed" as const,
      providerRequestId: null,
      responseChecksum: null,
      retryAfterMs: null,
    };
    await createEmployerFactsRepository(execute).settleEmployerFactCall({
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
});

describe("company events repository", () => {
  const row = Object.freeze({
    affectedCount: null,
    affectedPercentBp: null,
    companyDomain: null,
    companyName: "Synthetic Layoff Co",
    eventDate: "2026-08-01",
    kind: "layoff" as const,
    location: null,
    providerCompanyId: null,
    sourceUrl: null,
  });

  it("calls the web import and the worker ingest through separate functions", async () => {
    const imported = {
      duplicateCount: 0,
      insertedCount: 1,
      outcome: "imported",
      receivedCount: 1,
      schemaVersion: 1,
    };
    const web = executor(imported);
    await createCompanyEventsRepository(web).importCompanyEvents({
      actorAuthUserId: correlationId,
      actorMemberId: runId,
      correlationId,
      rows: [row],
      source: "member_csv",
    });
    expect(sql(web).text).toContain("private.import_company_events(");
    const worker = executor(imported);
    await createCompanyEventsIngestRepository(worker).ingestCompanyEvents({
      correlationId,
      rows: [row],
      source: "layoffs_fyi",
    });
    expect(sql(worker)).toEqual({
      text: expect.stringContaining("private.ingest_company_events("),
      values: ["layoffs_fyi", JSON.stringify([row]), correlationId],
    });
  });
});
