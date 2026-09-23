import { describe, expect, it, vi } from "vitest";

import type { RequestSourcingRunCommand } from "@provena/application";

import {
  createSourcingRunRepository,
  type SourcingRunQueryExecutor,
} from "../src/sourcing-run-repository.js";

const ids = {
  authUser: "11111111-1111-4111-8111-111111111111",
  claim: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  company: "77777777-7777-4777-8777-777777777777",
  correlation: "88888888-8888-4888-8888-888888888888",
  idempotency: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  job: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  member: "22222222-2222-4222-8222-222222222222",
  role: "33333333-3333-4333-8333-333333333333",
  run: "99999999-9999-4999-8999-999999999999",
  version: "55555555-5555-4555-8555-555555555555",
} as const;

const safeDatabaseError = "The runtime database is unavailable.";

function repository(rows: unknown) {
  const execute = vi.fn().mockResolvedValue(rows);
  return {
    execute,
    port: createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    ),
  };
}

const requestCommand: RequestSourcingRunCommand = Object.freeze({
  actorAuthUserId: ids.authUser,
  actorMemberId: ids.member,
  batchSize: 300,
  correlationId: ids.correlation,
  idempotencyKey: ids.idempotency,
  providerQuery: { filters: {} },
  roleId: ids.role,
  versionId: ids.version,
  versionLockVersion: 1n,
});

describe("requestSourcingRun", () => {
  it("maps a created row", async () => {
    const { port } = repository([
      {
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: ids.claim,
        outcome: "created",
        roleId: ids.role,
        runId: ids.run,
        runNumber: 1,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toMatchObject({
      outboxEventId: ids.claim,
      outcome: "created",
      runNumber: 1,
    });
  });

  it("maps a replayed row with a null outbox event id", async () => {
    const { port } = repository([
      {
        companyId: ids.company,
        jobId: ids.job,
        outboxEventId: null,
        outcome: "replayed",
        roleId: ids.role,
        runId: ids.run,
        runNumber: 1,
        wasReplayed: true,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toMatchObject({ outboxEventId: null, outcome: "replayed" });
  });

  it("maps a refusal row without throwing", async () => {
    const { port } = repository([
      {
        companyId: null,
        jobId: null,
        outboxEventId: null,
        outcome: "run_active",
        roleId: null,
        runId: null,
        runNumber: null,
        wasReplayed: false,
      },
    ]);
    const result = await port.requestSourcingRun(requestCommand);
    expect(result).toEqual({ outcome: "run_active" });
  });

  it("refuses locally on a malformed idempotency key without querying", async () => {
    const { port, execute } = repository([]);
    const result = await port.requestSourcingRun({
      ...requestCommand,
      idempotencyKey: "",
    });
    expect(result).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("wraps a thrown database error through the safe error factory", async () => {
    const execute = vi.fn().mockRejectedValue(new Error("connection reset"));
    const port = createSourcingRunRepository(
      execute as unknown as SourcingRunQueryExecutor,
      () => new Error(safeDatabaseError),
    );
    await expect(port.requestSourcingRun(requestCommand)).rejects.toThrow(
      safeDatabaseError,
    );
  });
});

describe("claimSourcingRun", () => {
  it("maps a claimed row", async () => {
    const { port } = repository([
      {
        claimToken: ids.claim,
        companyId: ids.company,
        jobId: ids.job,
        leaseExpiresAt: new Date("2026-09-18T00:03:00.000Z"),
        outcome: "claimed",
        requestedBatchSize: 300,
        roleId: ids.role,
        runId: ids.run,
        specJson: { filters: [], ranking: [], sort: "stable" },
      },
    ]);
    const result = await port.claimSourcingRun(ids.job);
    expect(result.outcome).toBe("claimed");
    if (result.outcome !== "claimed") return;
    expect(result.claim.claimToken).toBe(ids.claim);
    expect(result.claim.requestedBatchSize).toBe(300);
  });

  it("maps abandoned without throwing", async () => {
    const { port } = repository([
      {
        claimToken: null,
        companyId: null,
        jobId: ids.job,
        leaseExpiresAt: null,
        outcome: "abandoned",
        requestedBatchSize: null,
        roleId: null,
        runId: ids.run,
        specJson: null,
      },
    ]);
    const result = await port.claimSourcingRun(ids.job);
    expect(result).toEqual({ outcome: "abandoned" });
  });
});

describe("persistSourcingRunChunk", () => {
  const normalizedRow = Object.freeze({
    contentChecksum:
      "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    currentCompanyName: null,
    currentTitle: null,
    firstName: null,
    fullName: "Jane Doe",
    headline: null,
    lastName: null,
    linkedinUrl: "https://www.linkedin.com/in/jane-doe",
    matchRank: 1,
    matchScore: null,
    photoUrl: null,
    profileJson: { fullName: "Jane Doe" },
    providerPersonId: null,
    providerRank: 1,
    signalScores: Object.freeze({
      criteria: [],
      facts: Object.freeze({
        tenure: Object.freeze({
          averageMonths: null,
          currentMonths: null,
          employers: 0,
        }),
        trajectory: Object.freeze({
          label: "unknown" as const,
          promotions: 0,
          spanMonths: null,
        }),
      }),
      judgementPending: 0,
      schemaVersion: 1 as const,
    }),
  });

  it("serializes rows and maps a persisted result", async () => {
    const { port, execute } = repository([
      { identityConflictCount: 0, outcome: "persisted", persistedCount: 1 },
    ]);
    const result = await port.persistSourcingRunChunk({
      claimToken: ids.claim,
      jobId: ids.job,
      rows: [normalizedRow],
    });
    expect(result).toEqual({
      identityConflictCount: 0,
      outcome: "persisted",
      persistedCount: 1,
    });
    const call = execute.mock.calls[0]!;
    expect(JSON.parse(call[3] as string)).toEqual([normalizedRow]);
  });

  it("refuses locally rather than querying with zero rows", async () => {
    const { port, execute } = repository([]);
    const result = await port.persistSourcingRunChunk({
      claimToken: ids.claim,
      jobId: ids.job,
      rows: [],
    });
    expect(result.outcome).toBe("stale");
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("completeSourcingRun", () => {
  it("maps a completed result", async () => {
    const { port } = repository([
      { netNewCount: 4, outcome: "completed", runId: ids.run },
    ]);
    const result = await port.completeSourcingRun({
      claimToken: ids.claim,
      creditsUsedMilli: 1200,
      jobId: ids.job,
      quarantinedCount: 2,
      returnedCount: 10,
    });
    expect(result).toEqual({
      netNewCount: 4,
      outcome: "completed",
      runId: ids.run,
    });
  });
});

describe("failSourcingRun", () => {
  it("maps a failed outcome", async () => {
    const { port } = repository([{ outcome: "failed" }]);
    const result = await port.failSourcingRun({
      claimToken: ids.claim,
      creditsUsedMilli: null,
      errorCode: "provider_timeout",
      jobId: ids.job,
    });
    expect(result).toEqual({ outcome: "failed" });
  });
});

describe("deadLetterSourcingRun", () => {
  it("maps a dead_lettered outcome", async () => {
    const { port } = repository([
      { leaseExpiresAt: null, outcome: "dead_lettered" },
    ]);
    const result = await port.deadLetterSourcingRun(ids.job);
    expect(result).toEqual({ outcome: "dead_lettered" });
  });

  it("maps a busy outcome with its retry timestamp", async () => {
    const leaseExpiresAt = new Date("2026-09-18T00:03:00.000Z");
    const { port } = repository([{ leaseExpiresAt, outcome: "busy" }]);
    const result = await port.deadLetterSourcingRun(ids.job);
    expect(result).toEqual({
      outcome: "busy",
      retryAt: leaseExpiresAt.toISOString(),
    });
  });
});

describe("loadSourcingRunResultsPage", () => {
  const pageCommand = Object.freeze({
    actorAuthUserId: ids.authUser,
    actorMemberId: ids.member,
    afterRank: null,
    beforeRank: null,
    limit: 50,
    roleId: ids.role,
  });

  it("maps a page with rows", async () => {
    const { port } = repository([
      {
        failureCode: null,
        eligibleCount: 1,
        hasNext: false,
        hasPrevious: false,
        judgementCriteriaCount: 1,
        latestEvaluationJobId: ids.job,
        missingCount: 0,
        netNewCount: 1,
        outcome: "loaded",
        requestedBatchSize: 300,
        returnedCount: 1,
        scoredCount: 1,
        rowJson: {
          candidacyId: null,
          currentCompanyName: "Ramp",
          currentTitle: "AE",
          eligibility: "eligible",
          fullName: "Jane Doe",
          fullyScored: true,
          headline: "Sales",
          linkedinUrl: "https://www.linkedin.com/in/jane-doe",
          matchRank: 1,
          matchScore: 82.5,
          providerRank: 1,
          rankingReason: "Built payments infrastructure.",
          signalScores: {
            criteria: [],
            facts: {
              tenure: {
                averageMonths: null,
                currentMonths: null,
                employers: 0,
              },
              trajectory: { label: "unknown", promotions: 0, spanMonths: null },
            },
            judgementPending: 0,
            schemaVersion: 1,
          },
          tier: 1,
        },
        runCompletedAt: new Date("2026-09-18T00:12:00.000Z"),
        runCreatedAt: new Date("2026-09-18T00:11:00.000Z"),
        runId: ids.run,
        runNumber: 1,
        runStatus: "completed",
      },
    ]);
    const result = await port.loadSourcingRunResultsPage(pageCommand);
    expect(result.outcome).toBe("loaded");
    if (result.outcome !== "loaded") return;
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      fullName: "Jane Doe",
      fullyScored: true,
      matchRank: 1,
      matchScore: 82.5,
      providerRank: 1,
      rankingReason: "Built payments infrastructure.",
      tier: 1,
    });
    expect(result.run).toMatchObject({
      id: ids.run,
      judgementCriteriaCount: 1,
      status: "completed",
    });
  });

  it("maps an empty page (loaded, null rowJson) to zero rows", async () => {
    const { port } = repository([
      {
        failureCode: null,
        eligibleCount: 0,
        hasNext: false,
        hasPrevious: false,
        judgementCriteriaCount: 0,
        latestEvaluationJobId: ids.job,
        missingCount: 0,
        netNewCount: 0,
        outcome: "loaded",
        requestedBatchSize: 300,
        returnedCount: 0,
        scoredCount: 0,
        rowJson: null,
        runCompletedAt: new Date("2026-09-18T00:12:00.000Z"),
        runCreatedAt: new Date("2026-09-18T00:11:00.000Z"),
        runId: ids.run,
        runNumber: 1,
        runStatus: "completed",
      },
    ]);
    const result = await port.loadSourcingRunResultsPage(pageCommand);
    expect(result).toMatchObject({ outcome: "loaded", rows: [] });
  });

  it("maps no_completed_run", async () => {
    const { port } = repository([
      {
        failureCode: null,
        eligibleCount: null,
        hasNext: null,
        hasPrevious: null,
        judgementCriteriaCount: null,
        latestEvaluationJobId: null,
        missingCount: null,
        netNewCount: null,
        outcome: "no_completed_run",
        requestedBatchSize: null,
        returnedCount: null,
        scoredCount: null,
        rowJson: null,
        runCompletedAt: null,
        runCreatedAt: null,
        runId: null,
        runNumber: null,
        runStatus: null,
      },
    ]);
    const result = await port.loadSourcingRunResultsPage(pageCommand);
    expect(result).toEqual({ outcome: "no_completed_run" });
  });

  it("rejects a scoped envelope for a different run", async () => {
    const { port } = repository([
      {
        hasNext: false,
        hasPrevious: false,
        outcome: "loaded",
        rowJson: null,
        runJson: {
          batchSize: 300,
          completedAt: "2026-09-18T00:12:00.000Z",
          createdAt: "2026-09-18T00:11:00.000Z",
          failureCode: null,
          id: ids.job,
          judgementCriteriaCount: 0,
          netNewCount: 0,
          runNumber: 1,
          returnedCount: 0,
          status: "completed",
        },
      },
    ]);
    await expect(
      port.loadSourcingRunResultsPage({ ...pageCommand, runId: ids.run }),
    ).rejects.toThrow(safeDatabaseError);
  });

  it("does not treat an explicitly malformed run as absent", async () => {
    const { execute, port } = repository([]);
    await expect(
      port.loadSourcingRunResultsPage({ ...pageCommand, runId: "" }),
    ).resolves.toEqual({ outcome: "role_not_found" });
    expect(execute).not.toHaveBeenCalled();
  });
});
