import { describe, expect, it, vi } from "vitest";

import {
  candidateSignalPolicyV1,
  candidateSignalPolicyV2,
  type LoadCandidateSignalInputsResult,
} from "@provena/contracts";
import {
  computeCandidateSignalsChunk,
  parseLoadCandidateSignalInputsResult,
  type CandidateSignalsStore,
} from "../src/index.ts";

function testUuid(seed: number): string {
  return `00000000-0000-4000-8000-${String(seed).padStart(12, "0")}`;
}

const command = Object.freeze({
  afterResultId: null,
  correlationId: testUuid(2),
  expectedGeneration: 1,
  includeEmployerFacts: false,
  sourcingRunId: testUuid(4),
});

const evidence = (sourceFieldId: string, value: unknown) => ({
  availability: "present" as const,
  sourceFieldId,
  truncation: null,
  value,
});

function item(resultNumber: number) {
  return {
    companyEvents: null,
    employerFacts: null,
    profile: {
      collectionEvidence: {
        currentEmployment: { truncated: false },
        pastEmployment: { truncated: false },
      },
      currentEmployment: [],
      pastEmployment: [
        {
          companyHeadcount: null,
          companyName: evidence("employment.past.0.company_name", "Acme"),
          companyProviderId: null,
          companyStatus: null,
          endDate: evidence("employment.past.0.end_date", {
            precision: "day",
            value: "2026-08-01",
          }),
          ordinal: 0,
          scope: "past" as const,
          startDate: evidence("employment.past.0.start_date", {
            precision: "year",
            value: "2020",
          }),
          title: evidence("employment.past.0.title", "Software Engineer"),
        },
      ],
      profileUpdatedAt: null,
      schemaVersion: 1 as const,
    },
    profileSnapshotId: testUuid(300 + resultNumber),
    resultId: testUuid(200 + resultNumber),
    retrievalFlags: { openToWork: null, recentlyChangedJobs: null },
  };
}

function ready(
  overrides: Partial<
    Extract<LoadCandidateSignalInputsResult, { outcome: "ready" }>
  > = {},
): LoadCandidateSignalInputsResult {
  return {
    asOfDateUtc: "2026-09-11",
    companyEvents: "unavailable",
    employerFacts: "not_requested",
    generation: 1,
    items: [item(1)],
    nextAfterResultId: null,
    outcome: "ready",
    policy: {
      checksum: candidateSignalPolicyV1.checksum,
      content: candidateSignalPolicyV1.content,
      id: candidateSignalPolicyV1.id,
      versionNumber: 1,
    },
    retrievalFlags: "not_requested",
    roleTitle: "Senior Software Engineer",
    schemaVersion: 1,
    sourcingRunId: command.sourcingRunId,
    ...overrides,
  };
}

function store(
  loaded: LoadCandidateSignalInputsResult = ready(),
): CandidateSignalsStore {
  return {
    loadCandidateSignalInputs: vi.fn(async () => loaded),
    settleCandidateSignalEvaluations: vi.fn(async (input) => ({
      insertedCount: input.evaluations.length,
      outcome: "settled" as const,
      replayedCount: 0,
      schemaVersion: 1 as const,
      skippedCount: 0,
    })),
  };
}

describe("computeCandidateSignalsChunk", () => {
  it("settles under the exact v2 policy the database loaded", async () => {
    const signalStore = store(
      ready({
        policy: {
          checksum: candidateSignalPolicyV2.checksum,
          content: candidateSignalPolicyV2.content,
          id: candidateSignalPolicyV2.id,
          versionNumber: candidateSignalPolicyV2.versionNumber,
        },
      }),
    );
    await expect(
      computeCandidateSignalsChunk(signalStore, command),
    ).resolves.toMatchObject({ insertedCount: 1, outcome: "completed" });
    expect(
      vi.mocked(signalStore.settleCandidateSignalEvaluations).mock
        .calls[0]?.[0],
    ).toMatchObject({
      policyChecksum: candidateSignalPolicyV2.checksum,
      policyId: candidateSignalPolicyV2.id,
    });
  });

  it("computes, scores and settles one chunk under the exact policy", async () => {
    const signalStore = store();
    await expect(
      computeCandidateSignalsChunk(signalStore, command),
    ).resolves.toEqual({
      computedCount: 1,
      insertedCount: 1,
      nextAfterResultId: null,
      outcome: "completed",
      replayedCount: 0,
      skippedCount: 0,
    });
    expect(signalStore.loadCandidateSignalInputs).toHaveBeenCalledWith({
      ...command,
      maximumRows: 50,
    });
    const settled = vi.mocked(signalStore.settleCandidateSignalEvaluations).mock
      .calls[0]?.[0];
    expect(settled).toMatchObject({
      correlationId: command.correlationId,
      expectedGeneration: 1,
      policyChecksum: candidateSignalPolicyV1.checksum,
      policyId: candidateSignalPolicyV1.id,
      schemaVersion: 1,
      sourcingRunId: command.sourcingRunId,
    });
    expect(settled?.evaluations[0]).toMatchObject({
      inputs: {
        companyEvents: "unavailable",
        employerFacts: "not_requested",
        retrievalFlags: "not_requested",
        schemaVersion: 1,
      },
      receptivityScore: 65,
      resultId: testUuid(201),
      signals: {
        flags: {
          between_jobs: "met",
          employer_acquired: "unknown",
          recently_left: "met",
        },
        schemaVersion: 1,
      },
    });
  });

  it("advances by cursor without calling settlement for an empty chunk", async () => {
    const signalStore = store(
      ready({ items: [], nextAfterResultId: testUuid(250) }),
    );
    await expect(
      computeCandidateSignalsChunk(signalStore, command),
    ).resolves.toMatchObject({
      computedCount: 0,
      nextAfterResultId: testUuid(250),
      outcome: "advanced",
    });
    expect(signalStore.settleCandidateSignalEvaluations).not.toHaveBeenCalled();
  });

  it("fails closed when the stored policy content does not match its checksum", async () => {
    const policy = ready();
    if (policy.outcome !== "ready") throw new Error("fixture");
    const signalStore = store({
      ...policy,
      policy: {
        ...policy.policy,
        content: { ...policy.policy.content, baselineScore: 30 },
      },
    });
    await expect(
      computeCandidateSignalsChunk(signalStore, command),
    ).resolves.toEqual({ outcome: "unavailable" });
    expect(signalStore.settleCandidateSignalEvaluations).not.toHaveBeenCalled();
  });

  it("passes closed load and settlement refusals through", async () => {
    await expect(
      computeCandidateSignalsChunk(
        store({ outcome: "policy_unavailable", schemaVersion: 1 }),
        command,
      ),
    ).resolves.toEqual({ outcome: "policy_unavailable" });
    const pending = store({
      outcome: "employer_facts_pending",
      schemaVersion: 1,
    });
    await expect(
      computeCandidateSignalsChunk(pending, command),
    ).resolves.toEqual({ outcome: "employer_facts_pending" });
    expect(pending.settleCandidateSignalEvaluations).not.toHaveBeenCalled();
    expect(
      parseLoadCandidateSignalInputsResult({
        outcome: "employer_facts_pending",
        schemaVersion: 1,
      }).outcome,
    ).toBe("employer_facts_pending");
    const refused = store();
    vi.mocked(refused.settleCandidateSignalEvaluations).mockResolvedValue({
      outcome: "stale",
      schemaVersion: 1,
    });
    await expect(
      computeCandidateSignalsChunk(refused, command),
    ).resolves.toEqual({ outcome: "stale" });
  });

  it("refuses an invalid command or a mismatched generation", async () => {
    await expect(
      computeCandidateSignalsChunk(store(), {
        ...command,
        sourcingRunId: "not-a-uuid",
      }),
    ).resolves.toEqual({ outcome: "unavailable" });
    await expect(
      computeCandidateSignalsChunk(store(ready({ generation: 2 })), command),
    ).resolves.toEqual({ outcome: "unavailable" });
    const throwing = store();
    vi.mocked(throwing.loadCandidateSignalInputs).mockRejectedValue(
      new Error("database unavailable"),
    );
    await expect(
      computeCandidateSignalsChunk(throwing, command),
    ).resolves.toEqual({ outcome: "unavailable" });
  });

  it("rejects database answers outside the closed contract", () => {
    expect(() =>
      parseLoadCandidateSignalInputsResult({
        ...ready(),
        items: [item(1), item(1)],
      }),
    ).toThrow("Invalid candidate signal inputs.");
    expect(() =>
      parseLoadCandidateSignalInputsResult({ ...ready(), extra: true }),
    ).toThrow("Invalid candidate signal inputs.");
  });
});
