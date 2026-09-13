import { describe, expect, it, vi } from "vitest";

import {
  generateStrategyExpansion,
  type StrategyExpansionAgent,
  type StrategyExpansionWorkerStore,
} from "../src/strategy-expansion.ts";
import type {
  StrategyContentV2,
  StrategyExpansionProviderOutput,
} from "@provena/domain";

const id = (suffix: number) =>
  `00000000-0000-4000-8000-${suffix.toString().padStart(12, "0")}`;

const baseContent: StrategyContentV2 = {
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

const claimInput = {
  aggregates: {
    eligibleCount: 19,
    excludedDuplicateCount: 2,
    excludedIdentityConflictCount: 1,
    excludedRecentContactCount: 3,
    excludedSuppressedCount: 4,
    medianEvidenceCoverage: 0.75,
    qualifiedCount: 19,
    returnedCount: 40,
    tier1Count: 9,
    tier2Count: 10,
    tier3Count: 0,
  },
  baseContent,
  companyBrain: [{ key: "industry", value: "Software" }],
  completionRevisionId: id(1),
  countsChecksum: "a".repeat(64),
  proposalId: id(2),
  roleBrain: [{ key: "title", value: "VP Engineering" }],
  roleId: id(3),
  strategyVersionId: id(4),
};

const proposal: StrategyExpansionProviderOutput = {
  afterState: {
    ...baseContent,
    filters: {
      ...baseContent.filters,
      root: {
        ...baseContent.filters.root,
        children: [
          {
            field: "current_title",
            id: "title",
            kind: "text",
            match: "phrase",
            polarity: "include",
            value: "Engineering leader",
          },
        ],
      },
    },
  },
  changedBlocks: ["filters" as const],
  reason: "Broaden the equivalent current title while retaining safety policy.",
  schemaVersion: 1 as const,
  sourceReferences: [{ sourceKey: "title", sourceKind: "role_brain" as const }],
  warnings: [],
};

function fixture() {
  const claim = vi
    .fn<StrategyExpansionWorkerStore["claimStrategyExpansion"]>()
    .mockResolvedValue({
      claimToken: id(5),
      generation: 1,
      input: claimInput,
      metadata: {
        maximumOutputTokens: 4_000,
        model: "gpt-5.6-terra",
        promptSchemaHash: "c".repeat(64),
        promptTemplate: "Propose a bounded complete Strategy after-state.",
        timeoutMilliseconds: 30_000,
      },
      outcome: "claimed",
    });
  const settle = vi
    .fn<StrategyExpansionWorkerStore["settleStrategyExpansion"]>()
    .mockResolvedValue({ outcome: "proposed" });
  const deadLetter = vi
    .fn<StrategyExpansionWorkerStore["deadLetterStrategyExpansion"]>()
    .mockResolvedValue({ outcome: "finalized" });
  const generate = vi
    .fn<StrategyExpansionAgent["generate"]>()
    .mockResolvedValue({
      output: proposal,
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 7, inputTokens: 100, outputTokens: 50 },
    });
  const run = () =>
    generateStrategyExpansion(
      {
        agent: { generate },
        store: {
          claimStrategyExpansion: claim,
          deadLetterStrategyExpansion: deadLetter,
          settleStrategyExpansion: settle,
        },
      },
      {
        correlationId: id(6),
        outboxEventId: id(7),
        proposalId: id(2),
        workflowRunId: "workflow-1",
      },
      { claimToken: () => id(5) },
    );
  return { claim, deadLetter, generate, run, settle };
}

describe("generateStrategyExpansion", () => {
  it("makes one bounded call with aggregate and pinned Strategy inputs only", async () => {
    const f = fixture();
    await expect(f.run()).resolves.toEqual({ outcome: "proposed" });
    expect(f.claim).toHaveBeenCalledOnce();
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.generate.mock.calls[0]?.[0]).toEqual(claimInput);
    expect(JSON.stringify(f.generate.mock.calls[0]?.[0])).not.toMatch(
      /email|linkedin|person|phone|transcript/iu,
    );
    expect(f.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: null,
        output: proposal,
        usage: { estimatedCostMilliUsd: 7, inputTokens: 100, outputTokens: 50 },
      }),
    );
  });

  it("claims past the longest reviewed deadline and passes the pinned limits", async () => {
    const f = fixture();
    f.claim.mockResolvedValueOnce({
      ...(await f.claim.getMockImplementation()!({} as never)),
      metadata: {
        maximumOutputTokens: 16_000,
        model: "gpt-5-mini",
        promptSchemaHash: "c".repeat(64),
        promptTemplate: "Return only the changed blocks.",
        timeoutMilliseconds: 150_000,
      },
    } as never);
    await expect(f.run()).resolves.toEqual({ outcome: "proposed" });
    expect(f.claim).toHaveBeenCalledWith(
      expect.objectContaining({ leaseSeconds: 240 }),
    );
    expect(f.generate.mock.calls[0]?.[1]).toMatchObject({
      maximumOutputTokens: 16_000,
      timeoutMilliseconds: 150_000,
    });
  });

  it.each([
    { maximumOutputTokens: 16_000, timeoutMilliseconds: 30_000 },
    { maximumOutputTokens: 4_000, timeoutMilliseconds: 240_000 },
  ])(
    "settles unreviewed or lease-exceeding limits %o without a provider call",
    async (limits) => {
      const f = fixture();
      f.claim.mockResolvedValueOnce({
        ...(await f.claim.getMockImplementation()!({} as never)),
        metadata: {
          model: "gpt-5-mini",
          promptSchemaHash: "c".repeat(64),
          promptTemplate: "Return only the changed blocks.",
          ...limits,
        },
      } as never);
      await expect(f.run()).resolves.toEqual({ outcome: "proposed" });
      expect(f.generate).not.toHaveBeenCalled();
      expect(f.settle).toHaveBeenCalledWith(
        expect.objectContaining({
          errorCode: "configuration_unavailable",
          output: null,
          usage: null,
        }),
      );
    },
  );

  it("settles malformed provider output as invalid without retrying the model", async () => {
    const f = fixture();
    f.generate.mockResolvedValue({
      output: { ...proposal, changedBlocks: [] },
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 7, inputTokens: 100, outputTokens: 50 },
    });
    f.settle.mockResolvedValue({ outcome: "failed" });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "invalid_output", output: null }),
    );
  });

  it("settles a claimed input the loader refuses without a provider call", async () => {
    const f = fixture();
    f.claim.mockResolvedValue({
      claimToken: id(5),
      generation: 1,
      outcome: "input_invalid",
    });
    f.settle.mockResolvedValue({ outcome: "failed" });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.settle).toHaveBeenCalledExactlyOnceWith({
      claimToken: id(5),
      correlationId: id(6),
      errorCode: "input_invalid",
      generation: 1,
      output: null,
      proposalId: id(2),
      usage: null,
    });
  });

  it("persists controlled provider failure without a second call", async () => {
    const f = fixture();
    f.generate.mockResolvedValue({
      errorCode: "timeout",
      status: "failed",
    });
    f.settle.mockResolvedValue({ outcome: "failed" });
    await expect(f.run()).resolves.toEqual({ outcome: "failed" });
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: "timeout",
        output: null,
        usage: null,
      }),
    );
  });

  it("settles a complete unchanged result as a provider no-op", async () => {
    const f = fixture();
    f.generate.mockResolvedValue({
      output: { ...proposal, afterState: baseContent, changedBlocks: [] },
      status: "succeeded",
      usage: { estimatedCostMilliUsd: 7, inputTokens: 100, outputTokens: 50 },
    });
    f.settle.mockResolvedValue({ outcome: "no_change" });
    await expect(f.run()).resolves.toEqual({ outcome: "no_change" });
    expect(f.generate).toHaveBeenCalledOnce();
    expect(f.settle).toHaveBeenCalledWith(
      expect.objectContaining({
        errorCode: null,
        output: expect.objectContaining({ changedBlocks: [] }),
      }),
    );
  });

  it("does not call the model when the exact work was already settled", async () => {
    const f = fixture();
    f.claim.mockResolvedValue({ outcome: "already_terminal" });
    await expect(f.run()).resolves.toEqual({ outcome: "already_terminal" });
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.settle).not.toHaveBeenCalled();
  });
});
