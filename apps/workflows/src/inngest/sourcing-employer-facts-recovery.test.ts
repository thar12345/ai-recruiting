// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

import type {
  EmployerFactsPort,
  EmployerFactsStore,
} from "@provena/application";
import { candidateSignalPolicyV1 } from "@provena/contracts";
import { testUuid } from "@provena/testkit";

import type { EmployerFactsWorkflowSteps } from "./resolve-employer-facts";
import {
  recoverSourcingEmployerFacts,
  type SourcingEmployerFactsRecoveryStore,
} from "./sourcing-employer-facts-recovery";

const clock = Object.freeze({
  now: () => new Date("2026-09-11T12:00:00.000Z"),
});
const runId = testUuid(4);
const counts = Object.freeze({
  cachedCount: 0,
  employerCount: 2,
  enrichLoadedCount: 0,
  enrichRequestedCount: 0,
  factsLoadedCount: 2,
  failedCount: 0,
  notFoundCount: 0,
  pendingCount: 0,
  skippedBudgetCount: 0,
});

function scan(pendingCount: number) {
  return {
    expiredCallingCount: 1,
    outcome: "recovered" as const,
    runs: [
      {
        companyId: testUuid(1),
        correlationId: testUuid(2),
        generation: 1,
        pendingCount,
        roleId: testUuid(5),
        sourcingRunId: runId,
      },
    ],
    schemaVersion: 1 as const,
    stalledCount: pendingCount === 0 ? 3 : 0,
  };
}

function calling(providerCompanyId: number, attempt: number) {
  return {
    attemptId: testUuid(100 + attempt),
    claimToken: testUuid(200 + attempt),
    leaseExpiresAt: "2026-09-11T12:02:00.000Z",
    maxCreditsMilli: 30,
    outcome: "calling" as const,
    providerCompanyIds: [providerCompanyId],
    requestHash: "a".repeat(64),
    schemaVersion: 1 as const,
    tier: "search" as const,
  };
}

const signalsReady = Object.freeze({
  asOfDateUtc: "2026-09-11",
  companyEvents: "unavailable" as const,
  employerFacts: "loaded" as const,
  generation: 1,
  items: [],
  nextAfterResultId: null,
  outcome: "ready" as const,
  policy: {
    checksum: candidateSignalPolicyV1.checksum,
    content: candidateSignalPolicyV1.content,
    id: candidateSignalPolicyV1.id,
    versionNumber: candidateSignalPolicyV1.versionNumber,
  },
  retrievalFlags: "not_requested" as const,
  roleTitle: "Synthetic Software Engineer",
  schemaVersion: 1 as const,
  sourcingRunId: runId,
});

function stores(
  scanResult: unknown,
  admissions: Awaited<
    ReturnType<EmployerFactsStore["admitEmployerFactCall"]>
  >[] = [],
) {
  const admit = vi.fn<EmployerFactsStore["admitEmployerFactCall"]>();
  for (const admission of admissions) admit.mockResolvedValueOnce(admission);
  const facts: EmployerFactsStore = {
    admitEmployerFactCall: admit,
    registerEmployerFactRequests: vi.fn(async () => ({
      counts: { ...counts, pendingCount: 2 },
      outcome: "replayed" as const,
      schemaVersion: 1 as const,
    })),
    settleEmployerFactCall: vi.fn(async (input) => ({
      attemptState: "succeeded" as const,
      loadedCount: input.result.observations.length,
      notFoundCount: 0,
      outcome: "settled" as const,
      schemaVersion: 1 as const,
    })),
  };
  const recovery: SourcingEmployerFactsRecoveryStore = {
    loadCandidateSignalInputs: vi.fn(async () => signalsReady),
    recoverSourcingEmployerFacts: vi.fn(async () => scanResult as never),
    requestSourcingRunEnrichment: vi.fn(async () => ({
      outcome: "requested" as const,
      schemaVersion: 1 as const,
    })),
    settleCandidateSignalEvaluations: vi.fn(),
  };
  return { facts, recovery };
}

const provider: EmployerFactsPort = {
  enrichCompany: vi.fn(),
  provider: "crust",
  searchCompanies: vi.fn(async (request) => ({
    dispatched: true as const,
    metadata: {
      creditsUsedMilli: 30,
      privateRequestId: "synthetic-request",
      rateRemaining: null,
      retryAfterMs: null,
    },
    outcome: "accepted" as const,
    value: {
      observations: request.providerCompanyIds.map(
        (providerCompanyId: number) => ({
          acquisitionStatus: null,
          companyName: `Synthetic Employer ${providerCompanyId}`,
          headcountGrowth12mBp: null,
          headcountGrowth1mBp: null,
          headcountGrowth3mBp: null,
          headcountGrowth6mBp: null,
          headcountTotal: 42,
          lastFundingRoundType: "seed",
          lastFundraiseOn: "2021-02-01",
          providerCompanyId,
        }),
      ),
      responseBytes: 256,
      responseChecksum: "b".repeat(64),
    },
  })),
};

function steps() {
  const ids: string[] = [];
  const sleeps: string[] = [];
  const tools: EmployerFactsWorkflowSteps = {
    run: async (id, operation) => {
      ids.push(id);
      return JSON.parse(JSON.stringify(await operation())) as unknown;
    },
    sleep: async (id) => {
      sleeps.push(id);
    },
  };
  return { ids, sleeps, tools };
}

describe("employer facts recovery", () => {
  it("re-drives a Run's pending requests through admission, then computes signals and offers enrichment", async () => {
    const { facts, recovery } = stores(scan(2), [
      calling(101, 1),
      { outcome: "wait", retryAfterMs: 4000, schemaVersion: 1 },
      calling(102, 2),
      { counts, outcome: "complete", schemaVersion: 1 },
    ]);
    const tools = steps();
    const summary = await recoverSourcingEmployerFacts(
      { provider, store: facts },
      recovery,
      tools.tools,
      testUuid(9),
      clock,
    );
    expect(summary).toEqual({
      enrichmentRequested: 1,
      expiredCallingCount: 1,
      factsDeferred: 0,
      outcome: "completed",
      runsExamined: 1,
      signalsCompleted: 1,
      stalledCount: 0,
    });
    expect(tools.ids).toEqual([
      "recover-sourcing-employer-facts",
      "recover-employer-facts-r0-register-employer-fact-requests",
      "recover-employer-facts-r0-resolve-employer-facts-0",
      "recover-employer-facts-r0-resolve-employer-facts-1",
      "recover-employer-facts-r0-resolve-employer-facts-2",
      "recover-employer-facts-r0-resolve-employer-facts-3",
      "recover-employer-facts-r0-compute-candidate-signals-0",
      "recover-employer-facts-r0-request-sourcing-run-enrichment",
    ]);
    expect(tools.sleeps).toEqual([
      "recover-employer-facts-r0-wait-employer-facts-1",
    ]);
    expect(recovery.recoverSourcingEmployerFacts).toHaveBeenCalledWith({
      correlationId: testUuid(9),
      maximumRuns: 3,
    });
    expect(facts.admitEmployerFactCall).toHaveBeenCalledWith({
      correlationId: testUuid(2),
      expectedGeneration: 1,
      sourcingRunId: runId,
    });
    expect(provider.searchCompanies).toHaveBeenCalledTimes(2);
    expect(recovery.loadCandidateSignalInputs).toHaveBeenCalledWith(
      expect.objectContaining({ includeEmployerFacts: true }),
    );
  });

  it("computes signals without any admission for a Run whose stalled requests were closed", async () => {
    const { facts, recovery } = stores(scan(0));
    const tools = steps();
    const summary = await recoverSourcingEmployerFacts(
      { provider, store: facts },
      recovery,
      tools.tools,
      testUuid(9),
      clock,
    );
    expect(summary).toMatchObject({
      enrichmentRequested: 1,
      outcome: "completed",
      signalsCompleted: 1,
      stalledCount: 3,
    });
    expect(facts.registerEmployerFactRequests).not.toHaveBeenCalled();
    expect(facts.admitEmployerFactCall).not.toHaveBeenCalled();
    expect(tools.ids).toEqual([
      "recover-sourcing-employer-facts",
      "recover-employer-facts-r0-compute-candidate-signals-0",
      "recover-employer-facts-r0-request-sourcing-run-enrichment",
    ]);
  });

  it("leaves signals and enrichment for a later pass while facts are still pending", async () => {
    const { facts, recovery } = stores(
      scan(2),
      Array.from({ length: 9 }, () => ({
        outcome: "wait" as const,
        retryAfterMs: 125_000,
        schemaVersion: 1 as const,
      })),
    );
    vi.mocked(recovery.loadCandidateSignalInputs).mockResolvedValue({
      outcome: "employer_facts_pending",
      schemaVersion: 1,
    });
    const summary = await recoverSourcingEmployerFacts(
      { provider, store: facts },
      recovery,
      steps().tools,
      testUuid(9),
      clock,
    );
    expect(summary).toMatchObject({
      enrichmentRequested: 0,
      factsDeferred: 1,
      outcome: "completed",
      signalsCompleted: 0,
    });
    expect(provider.searchCompanies).not.toHaveBeenCalled();
    expect(recovery.settleCandidateSignalEvaluations).not.toHaveBeenCalled();
    expect(recovery.requestSourcingRunEnrichment).not.toHaveBeenCalled();
  });

  it("does not scan or admit anything when the employer-facts provider is not selected", async () => {
    const { recovery } = stores(scan(2));
    const tools = steps();
    await expect(
      recoverSourcingEmployerFacts(
        null,
        recovery,
        tools.tools,
        testUuid(9),
        clock,
      ),
    ).resolves.toMatchObject({ outcome: "disabled", runsExamined: 0 });
    expect(tools.ids).toEqual([]);
    expect(recovery.recoverSourcingEmployerFacts).not.toHaveBeenCalled();
  });

  it("reports an unavailable or malformed scan without entering admission", async () => {
    const outage = stores(scan(2));
    vi.mocked(outage.recovery.recoverSourcingEmployerFacts).mockRejectedValue(
      new Error("synthetic database outage"),
    );
    await expect(
      recoverSourcingEmployerFacts(
        { provider, store: outage.facts },
        outage.recovery,
        steps().tools,
        testUuid(9),
        clock,
      ),
    ).resolves.toMatchObject({ outcome: "unavailable" });
    expect(outage.facts.admitEmployerFactCall).not.toHaveBeenCalled();

    const oversized = stores({
      ...scan(2),
      runs: Array.from({ length: 4 }, (_, index) => ({
        ...scan(2).runs[0],
        sourcingRunId: testUuid(40 + index),
      })),
    });
    await expect(
      recoverSourcingEmployerFacts(
        { provider, store: oversized.facts },
        oversized.recovery,
        steps().tools,
        testUuid(9),
        clock,
      ),
    ).resolves.toMatchObject({ outcome: "unavailable" });
    expect(oversized.facts.admitEmployerFactCall).not.toHaveBeenCalled();
  });
});
