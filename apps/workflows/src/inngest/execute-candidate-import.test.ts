// @vitest-environment node

import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";

import {
  buildSuppliedCandidateImportProfile,
  unavailableCandidateImportLookup,
  type CandidateImportLookupPort,
} from "@provena/application";
import { testUuid } from "@provena/testkit";

import {
  createExecuteCandidateImport,
  type CandidateImportExecutionStore,
} from "./execute-candidate-import";

const event = Object.freeze({
  data: Object.freeze({
    candidacyId: null,
    causationId: null,
    companyId: testUuid(1),
    correlationId: testUuid(2),
    outboxEventId: testUuid(3),
    recordId: testUuid(4),
    roleId: testUuid(5),
    schemaVersion: 1 as const,
  }),
  name: "provena/candidate-import.execute.requested.v1" as const,
});

const namedRow = Object.freeze({
  company: "Analytical Engines",
  fullName: "Ada Lovelace",
  linkedInUrl: null,
  location: "London",
  profileText: "Published the first algorithm.",
  title: "Mathematician",
});
const urlOnlyRow = Object.freeze({
  company: null,
  fullName: null,
  linkedInUrl: "linkedin.com/in/url-only-candidate",
  location: null,
  profileText: null,
  title: null,
});

function store(
  overrides: Partial<CandidateImportExecutionStore> = {},
): CandidateImportExecutionStore {
  return {
    admitCandidateImportLookup: vi.fn(async (input) =>
      input.importRowId === testUuid(9)
        ? { outcome: "no_lookup" as const }
        : {
            outcome: "calling" as const,
            attemptId: testUuid(20),
            claimToken: testUuid(21),
            requestHash: "a".repeat(64),
          },
    ),
    registerCandidateImportWorkflow: vi.fn(async () => ({
      generation: 1,
      outcome: "registered" as const,
      sourcingRunId: testUuid(6),
    })),
    loadCandidateImportWorkPage: vi.fn(async () => ({
      failedCount: 0,
      pendingCount: 2,
      succeededCount: 0,
      outcome: "ready" as const,
      roleId: event.data.roleId,
      rows: [
        {
          importRowId: testUuid(7),
          normalized: namedRow,
          revision: 1,
          rowRevisionId: testUuid(8),
        },
        {
          importRowId: testUuid(9),
          normalized: urlOnlyRow,
          revision: 1,
          rowRevisionId: testUuid(10),
        },
      ],
      sourcingRunId: testUuid(6),
    })),
    settleCandidateImportRow: vi
      .fn()
      .mockResolvedValueOnce({
        failedCount: 0,
        outcome: "settled" as const,
        pendingCount: 1,
        sourcingRunId: testUuid(6),
        succeededCount: 1,
      })
      .mockResolvedValueOnce({
        failedCount: 1,
        outcome: "settled" as const,
        pendingCount: 0,
        sourcingRunId: testUuid(6),
        succeededCount: 1,
      }),
    surfaceCandidateImportResults: vi.fn(async () => ({
      advancedCount: 1,
      completionRevision: 1,
      eligibleCount: 1,
      evaluationWorkCount: 1,
      excludedCount: 0,
      outcome: "completed" as const,
      remainingCount: 0,
      sourcingRunId: testUuid(6),
    })),
    loadSourcingEvaluationDeliveryPage: vi.fn(async () => ({
      completionRevision: 1,
      deliveries: [],
      nextWorkItemId: null,
      outcome: "ready" as const,
    })),
    reserveSourcingEvaluationDelivery: vi.fn(async (target) => ({
      outcome: "reserved" as const,
      reservation: target,
    })),
    acknowledgeSourcingEvaluationDelivery: vi.fn(async () => ({
      outcome: "acknowledged" as const,
    })),
    markSourcingEvaluationDeliveryFailed: vi.fn(async () => ({
      outcome: "dead_lettered" as const,
    })),
    reconcileSourcingRun: vi.fn(async () => ({
      completionRevision: 1,
      countsChecksum: null,
      outcome: "reconciled" as const,
      status: "evaluating" as const,
    })),
    ...overrides,
  };
}

function provider(): CandidateImportLookupPort {
  const profile = buildSuppliedCandidateImportProfile(namedRow);
  if (profile === null)
    throw new Error("Invalid Candidate Import test fixture.");
  return {
    lookupExactNameAndCompany: vi.fn(async () => ({
      observation: {
        candidates: [{ ...profile, evidenceScope: "search" as const }],
        cursorState: "provider_exhausted" as const,
        outcome: "found" as const,
        totalCount: 1,
      },
      receipt: {
        creditsUsedMilli: 30,
        cursorState: "provider_exhausted" as const,
        endpoint: "search" as const,
        evidence: { profiles: [profile] },
        evidenceChecksum: "c".repeat(64),
        maximumCreditsMilli: 60,
        providerDispatched: true,
        providerRequestId: "private-request-id-never-crosses",
        requestCardinality: 2 as const,
        requestHash: "a".repeat(64),
        totalCount: 1,
        usageOutcome: "known" as const,
      },
    })),
  };
}

function workflow(
  executionStore: CandidateImportExecutionStore,
  lookup: CandidateImportLookupPort,
) {
  return createExecuteCandidateImport(
    new Inngest({ id: "candidate-import-test", isDev: true }),
    executionStore,
    lookup,
  );
}

describe("candidate import executor", () => {
  it("uses a Member-selected stored match without another provider operation", async () => {
    const profile = buildSuppliedCandidateImportProfile(namedRow);
    if (profile === null) throw new Error("Invalid fixture");
    const executionStore = store({
      admitCandidateImportLookup: vi.fn(async (input) =>
        input.importRowId === testUuid(9)
          ? { outcome: "no_lookup" as const }
          : {
              outcome: "selected" as const,
              profile: { ...profile, evidenceScope: "search" as const },
              profileChecksum: "d".repeat(64),
              sourceReceiptId: testUuid(30),
              requestHash: "a".repeat(64),
            },
      ),
    });
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
    expect(executionStore.settleCandidateImportRow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        resolution: "matched",
        profile: expect.objectContaining({ evidenceScope: "search" }),
        receipt: expect.objectContaining({
          sourceReceiptId: testUuid(30),
          providerDispatched: false,
          usageOutcome: "not_dispatched",
        }),
      }),
    );
  });
  it("resumes surfacing after all lookup settlements committed but their step acknowledgment was lost", async () => {
    const executionStore = store({
      loadCandidateImportWorkPage: vi.fn(async () => ({
        outcome: "ready" as const,
        roleId: event.data.roleId,
        sourcingRunId: testUuid(6),
        rows: [],
        failedCount: 1,
        pendingCount: 0,
        succeededCount: 1,
      })),
    });
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
    expect(executionStore.settleCandidateImportRow).not.toHaveBeenCalled();
    expect(executionStore.surfaceCandidateImportResults).toHaveBeenCalledOnce();
    expect(result.result).toMatchObject({ succeededCount: 1, failedCount: 1 });
  });
  it("settles an expired calling fence as unknown without buying a replacement", async () => {
    const unavailable =
      await unavailableCandidateImportLookup.lookupExactNameAndCompany({
        company: namedRow.company,
        fullName: namedRow.fullName,
        limit: 2,
        maximumCreditsMilli: 60,
      });
    const executionStore = store({
      admitCandidateImportLookup: vi.fn(async (input) =>
        input.importRowId === testUuid(9)
          ? { outcome: "no_lookup" as const }
          : {
              outcome: "uncertain" as const,
              attemptId: testUuid(20),
              claimToken: testUuid(21),
              requestHash: unavailable.receipt.requestHash,
            },
      ),
    });
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
    expect(executionStore.settleCandidateImportRow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        resolution: "provider_unavailable",
        profile: null,
        receipt: expect.objectContaining({
          attemptId: testUuid(20),
          claimToken: testUuid(21),
          providerDispatched: true,
          usageOutcome: "unknown",
          creditsUsedMilli: null,
        }),
      }),
    );
  });

  it.each(["inactive", "stale", "retry_exhausted"] as const)(
    "does not invoke or settle a refused %s admission",
    async (outcome) => {
      const executionStore = store({
        admitCandidateImportLookup: vi.fn(async () => ({ outcome })),
      });
      const lookup = provider();
      const result = await new InngestTestEngine({
        function: workflow(executionStore, lookup),
      }).execute({ events: [event] });
      expect(result.error).toBeDefined();
      expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
      expect(executionStore.settleCandidateImportRow).not.toHaveBeenCalled();
      expect(
        executionStore.surfaceCandidateImportResults,
      ).not.toHaveBeenCalled();
    },
  );

  it("records a missing capability as non-dispatch and never falls back to a supplied identity", async () => {
    const executionStore = store({
      admitCandidateImportLookup: vi.fn(async () => ({
        outcome: "capability_unavailable" as const,
      })),
    });
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });
    expect(result.error).toBeUndefined();
    expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
    expect(executionStore.settleCandidateImportRow).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        resolution: "provider_unavailable",
        profile: null,
        receipt: expect.objectContaining({
          providerDispatched: false,
          usageOutcome: "not_dispatched",
        }),
      }),
    );
  });

  it("resolves selected rows, leaves URL-only input repairable and shares evaluation delivery", async () => {
    const executionStore = store();
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toMatchObject({
      failedCount: 1,
      importId: event.data.recordId,
      outcome: "completed",
      succeededCount: 1,
    });
    expect(lookup.lookupExactNameAndCompany).toHaveBeenCalledOnce();
    expect(lookup.lookupExactNameAndCompany).toHaveBeenCalledWith({
      company: namedRow.company,
      fullName: namedRow.fullName,
      limit: 2,
      maximumCreditsMilli: 60,
    });
    expect(executionStore.settleCandidateImportRow).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        errorCode: "url_lookup_release_blocked",
        profile: null,
        receipt: expect.objectContaining({
          endpoint: "profile",
          maximumCreditsMilli: 0,
          providerDispatched: false,
          usageOutcome: "not_dispatched",
        }),
        resolution: "needs_information",
      }),
    );
    const serializedStepOutputs = JSON.stringify(
      Object.fromEntries(
        await Promise.all(
          Object.entries(result.state).map(async ([name, output]) => [
            name,
            await output,
          ]),
        ),
      ),
    );
    expect(serializedStepOutputs).not.toMatch(
      /Ada Lovelace|linkedin\.com\/in|private-request-id-never-crosses|Published the first algorithm/,
    );
  });

  it("does not touch provider or surface work when registration is stale", async () => {
    const executionStore = store({
      registerCandidateImportWorkflow: vi.fn(async () => ({
        outcome: "stale" as const,
      })),
    });
    const lookup = provider();
    const result = await new InngestTestEngine({
      function: workflow(executionStore, lookup),
    }).execute({ events: [event] });

    expect(result.error).toBeUndefined();
    expect(result.result).toEqual({
      importId: event.data.recordId,
      outcome: "stale",
    });
    expect(lookup.lookupExactNameAndCompany).not.toHaveBeenCalled();
    expect(executionStore.loadCandidateImportWorkPage).not.toHaveBeenCalled();
    expect(executionStore.surfaceCandidateImportResults).not.toHaveBeenCalled();
  });
});
