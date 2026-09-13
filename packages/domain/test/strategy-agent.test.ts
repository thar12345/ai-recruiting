import { describe, expect, it } from "vitest";

import {
  canonicalStrategyAgentHistoryJson,
  canonicalStrategyChangeProposalJsonV1,
  checksumStrategyAgentBusinessDataEnvelope,
  checksumStrategyAgentHistoryV1,
  checksumStrategyAgentMemberMessage,
  checksumStrategyChangeProposalV1,
  checksumStrategyProposalDiffV1,
  deriveStrategyAgentConfirmedGroundingV1,
  measureStrategyAgentInput,
  normalizeStrategyAgentHistoryManifestV1,
  normalizeStrategyAgentMemberMessage,
  strategyAgentInputMaximumCodePoints,
  strategyAgentInputMaximumMessageCount,
  strategyAgentInputMaximumStrategyVersionCount,
  strategyAgentInputMaximumUtf8Bytes,
  strategyAgentMemberMessageSourceKey,
  type StrategyAgentHistoryManifestV1,
  type StrategyContentV1,
  type StrategyGroundingManifestV1,
} from "../src/index.js";

const ids = Object.freeze({
  conversation: "00000000-0000-4000-8000-000000000101",
  member: "00000000-0000-4000-8000-000000000102",
  message: "00000000-0000-4000-8000-000000000103",
  strategy: "00000000-0000-4000-8000-000000000104",
  version: "00000000-0000-4000-8000-000000000105",
});

const content = Object.freeze({
  criteria: Object.freeze({
    items: Object.freeze([
      Object.freeze({
        description: "Prioritize TypeScript depth.",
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
          id: "typescript",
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
}) satisfies StrategyContentV1;

const grounding = Object.freeze({
  entries: Object.freeze([
    Object.freeze({
      block: "filters" as const,
      itemKey: "typescript",
      sources: Object.freeze([
        Object.freeze({
          contentChecksum: "a".repeat(64),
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
          contentChecksum: "a".repeat(64),
          sourceKey: "role_source_001",
          sourceKind: "role_brain_item" as const,
        }),
      ]),
    }),
  ]),
  schemaVersion: 1 as const,
}) satisfies StrategyGroundingManifestV1;

function manifest(): StrategyAgentHistoryManifestV1 {
  return Object.freeze({
    conversationId: ids.conversation,
    messageHistoryThroughSequenceNumber: 1,
    messages: Object.freeze([
      Object.freeze({
        aiRunId: null,
        assistantKind: null,
        content: "Explain this Strategy.",
        id: ids.message,
        memberId: ids.member,
        messageRole: "member" as const,
        refusalTopic: null,
        sequenceNumber: 1,
        sources: Object.freeze([]),
        warningCode: null,
      }),
    ]),
    schemaVersion: 1,
    strategyHistoryThroughVersionNumber: 1,
    strategyId: ids.strategy,
    strategyVersions: Object.freeze([
      Object.freeze({
        changeReason: null,
        contentChecksum: "b".repeat(64),
        createdByMemberId: null,
        creationChannel: "brain_generation" as const,
        groundingChecksum: "c".repeat(64),
        id: ids.version,
        initiatedByMemberId: ids.member,
        parentVersionId: null,
        readableDiff: null,
        sources: Object.freeze([
          Object.freeze({
            block: "filters" as const,
            contentChecksum: "a".repeat(64),
            itemKey: "typescript",
            sourceKey: "role_source_001",
            sourceKind: "role_brain_item" as const,
            sourceOrdinal: 0,
          }),
        ]),
        versionNumber: 1,
      }),
    ]),
  });
}

describe("Strategy agent domain", () => {
  it("freezes the lossless bounds and canonical Member-message rule", async () => {
    expect(strategyAgentInputMaximumUtf8Bytes).toBe(900_000);
    expect(strategyAgentInputMaximumCodePoints).toBe(250_000);
    expect(strategyAgentInputMaximumMessageCount).toBe(1_000);
    expect(strategyAgentInputMaximumStrategyVersionCount).toBe(1_000);
    expect(normalizeStrategyAgentMemberMessage("  Explain\tthis.  ")).toBe(
      "Explain this.",
    );
    await expect(
      checksumStrategyAgentMemberMessage("  Explain\tthis.  "),
    ).resolves.toMatch(/^[0-9a-f]{64}$/u);
  });

  it("canonicalizes and hashes an exact contiguous history manifest", async () => {
    const normalized = normalizeStrategyAgentHistoryManifestV1(manifest());
    expect(normalized.ok).toBe(true);
    expect(canonicalStrategyAgentHistoryJson(manifest())).toContain(
      `"conversationId":"${ids.conversation}"`,
    );
    await expect(checksumStrategyAgentHistoryV1(manifest())).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
    expect(
      normalizeStrategyAgentHistoryManifestV1({
        ...manifest(),
        messages: [{ ...manifest().messages[0], sequenceNumber: 2 }],
      }),
    ).toMatchObject({ ok: false });
  });

  it("hashes the complete canonical business envelope without key-order drift", async () => {
    const first = {
      asOfDate: "2026-09-04",
      company: { id: ids.strategy, name: "Acme" },
      schemaVersion: 1,
    };
    const reordered = {
      schemaVersion: 1,
      company: { name: "Acme", id: ids.strategy },
      asOfDate: "2026-09-04",
    };
    const checksum = await checksumStrategyAgentBusinessDataEnvelope(first);
    await expect(
      checksumStrategyAgentBusinessDataEnvelope(reordered),
    ).resolves.toBe(checksum);
    await expect(
      checksumStrategyAgentBusinessDataEnvelope({
        ...first,
        asOfDate: "2026-09-05",
      }),
    ).resolves.not.toBe(checksum);
    expect(checksum).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("rejects reordered source rows instead of silently canonicalizing them", () => {
    const source = manifest().strategyVersions[0]!.sources[0]!;
    expect(
      normalizeStrategyAgentHistoryManifestV1({
        ...manifest(),
        strategyVersions: [
          {
            ...manifest().strategyVersions[0],
            sources: [
              { ...source, itemKey: "zulu" },
              { ...source, itemKey: "alpha" },
            ],
          },
        ],
      }),
    ).toMatchObject({ ok: false });
  });

  it("accepts an assistant history message with canonical grounded sources", () => {
    const history = manifest();
    expect(
      normalizeStrategyAgentHistoryManifestV1({
        ...history,
        messageHistoryThroughSequenceNumber: 2,
        messages: [
          history.messages[0],
          {
            aiRunId: "00000000-0000-4000-8000-000000000113",
            assistantKind: "grounded_explanation",
            content: "The requirement is grounded in the Role Brain.",
            id: "00000000-0000-4000-8000-000000000114",
            memberId: null,
            messageRole: "assistant",
            refusalTopic: null,
            sequenceNumber: 2,
            sources: [
              {
                claimKey: "explanation",
                contentChecksum: "a".repeat(64),
                sourceKey: "role_source_001",
                sourceKind: "role_brain_item",
                sourceOrdinal: 0,
              },
            ],
            warningCode: null,
          },
        ],
      }),
    ).toMatchObject({ ok: true });
  });

  it("continues from assistant history containing the full persisted source union", () => {
    const history = manifest();
    const source = (claimKey: string, sourceOrdinal: number) => ({
      claimKey,
      contentChecksum: "a".repeat(64),
      sourceKey: `role_source_${String(sourceOrdinal).padStart(3, "0")}`,
      sourceKind: "role_brain_item" as const,
      sourceOrdinal,
    });
    const persistedSources = [
      ...Array.from({ length: 100 }, (_, index) =>
        source("assistant_claim", index),
      ),
      ...Array.from({ length: 100 }, (_, index) =>
        source("proposal_claim", index),
      ),
    ];
    const assistantMessage = {
      aiRunId: "00000000-0000-4000-8000-000000000113",
      assistantKind: "proposed_change" as const,
      content: "The proposed change retains all grounded references.",
      id: "00000000-0000-4000-8000-000000000114",
      memberId: null,
      messageRole: "assistant" as const,
      refusalTopic: null,
      sequenceNumber: 2,
      sources: persistedSources,
      warningCode: null,
    };

    expect(
      normalizeStrategyAgentHistoryManifestV1({
        ...history,
        messageHistoryThroughSequenceNumber: 2,
        messages: [history.messages[0], assistantMessage],
      }),
    ).toMatchObject({ ok: true });
    expect(
      normalizeStrategyAgentHistoryManifestV1({
        ...history,
        messageHistoryThroughSequenceNumber: 2,
        messages: [
          history.messages[0],
          {
            ...assistantMessage,
            sources: [...persistedSources, source("third_claim", 0)],
          },
        ],
      }),
    ).toMatchObject({ ok: false });
  });

  it("measures UTF-8 bytes and code points without truncation", () => {
    const measurement = measureStrategyAgentInput(
      { message: "é😀" },
      {
        messageCount: 1,
        strategyVersionCount: 1,
      },
    );
    expect(measurement.canonicalUtf8ByteCount).toBeGreaterThan(
      measurement.canonicalCodePointCount,
    );
    expect(measurement.withinBounds).toBe(true);
    expect(
      measureStrategyAgentInput(
        {},
        {
          messageCount: 1_001,
          strategyVersionCount: 1,
        },
      ).withinBounds,
    ).toBe(false);
  });

  it("enforces every lossless envelope ceiling at its exact boundary", () => {
    expect(
      measureStrategyAgentInput("x".repeat(249_998), {
        messageCount: 1_000,
        strategyVersionCount: 1_000,
      }),
    ).toMatchObject({
      canonicalCodePointCount: 250_000,
      withinBounds: true,
    });
    expect(
      measureStrategyAgentInput("x".repeat(249_999), {
        messageCount: 1,
        strategyVersionCount: 1,
      }),
    ).toMatchObject({
      canonicalCodePointCount: 250_001,
      withinBounds: false,
    });
    expect(
      measureStrategyAgentInput("😀".repeat(224_999), {
        messageCount: 1,
        strategyVersionCount: 1,
      }),
    ).toMatchObject({
      canonicalUtf8ByteCount: 899_998,
      withinBounds: true,
    });
    expect(
      measureStrategyAgentInput("😀".repeat(225_000), {
        messageCount: 1,
        strategyVersionCount: 1,
      }),
    ).toMatchObject({
      canonicalUtf8ByteCount: 900_002,
      withinBounds: false,
    });
    expect(
      measureStrategyAgentInput(
        {},
        {
          messageCount: 1,
          strategyVersionCount: 1_001,
        },
      ).withinBounds,
    ).toBe(false);
  });

  it("hashes only the frozen readable-diff and proposal fields", async () => {
    const readableDiff = Object.freeze({
      changedBlocks: Object.freeze(["criteria" as const]),
      schemaVersion: 1 as const,
    });
    const diffChecksum = await checksumStrategyProposalDiffV1(readableDiff);
    const proposal = {
      baseContentChecksum: "b".repeat(64),
      baseGroundingChecksum: "c".repeat(64),
      baseStrategyLockVersion: 2,
      baseStrategyVersionId: ids.version,
      changedBlocks: Object.freeze(["criteria" as const]),
      criteria: content.criteria,
      diffChecksum,
      filters: null,
      memberMessageId: ids.message,
      requiresWarningAcknowledgement: false,
      schemaVersion: 1 as const,
      strategyId: ids.strategy,
    };
    expect(canonicalStrategyChangeProposalJsonV1(proposal)).not.toContain(
      "assistantMessageId",
    );
    await expect(checksumStrategyChangeProposalV1(proposal)).resolves.toMatch(
      /^[0-9a-f]{64}$/u,
    );
  });

  it("copies stable lineage and grounds changed content in the Member message", async () => {
    const changed = Object.freeze({
      ...content,
      criteria: Object.freeze({
        ...content.criteria,
        items: Object.freeze([
          Object.freeze({
            ...content.criteria.items[0]!,
            description: "Require exceptional TypeScript depth.",
          }),
        ]),
      }),
    });
    const result = await deriveStrategyAgentConfirmedGroundingV1({
      baseContent: content,
      baseGrounding: grounding,
      editedContent: changed,
      memberMessage: "Raise the TypeScript bar.",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(
      result.value.entries.find((entry) => entry.itemKey === "typescript")
        ?.sources,
    ).toEqual(grounding.entries[0]!.sources);
    expect(
      result.value.entries.find((entry) => entry.itemKey === "typescript_depth")
        ?.sources,
    ).toEqual([
      expect.objectContaining({
        sourceKey: strategyAgentMemberMessageSourceKey,
        sourceKind: "member_message",
      }),
    ]);
  });

  it("keeps the sources of a criterion whose only change is its position", async () => {
    const leadership = Object.freeze({
      description: "Has led a platform team.",
      effect: "positive" as const,
      hardConstraintFilterIds: Object.freeze([]),
      id: "platform_leadership",
      label: "Platform leadership",
      magnitude: 2 as const,
      ordinal: 0,
      weightLabel: "medium" as const,
    });
    const typescriptDepth = content.criteria.items[0]!;
    const base = Object.freeze({
      ...content,
      criteria: Object.freeze({
        ...content.criteria,
        items: Object.freeze([
          leadership,
          Object.freeze({ ...typescriptDepth, ordinal: 1 }),
        ]),
      }),
    }) satisfies StrategyContentV1;
    const leadershipSources = Object.freeze([
      Object.freeze({
        contentChecksum: "b".repeat(64),
        sourceKey: "role_source_002",
        sourceKind: "role_brain_item" as const,
      }),
    ]);
    const baseGrounding = Object.freeze({
      entries: Object.freeze([
        grounding.entries[0]!,
        Object.freeze({
          block: "criteria" as const,
          itemKey: "platform_leadership",
          sources: leadershipSources,
        }),
        grounding.entries[1]!,
      ]),
      schemaVersion: 1 as const,
    }) satisfies StrategyGroundingManifestV1;
    const moved = (description: string) =>
      Object.freeze({
        ...content,
        criteria: Object.freeze({
          ...content.criteria,
          items: Object.freeze([
            Object.freeze({ ...typescriptDepth, description, ordinal: 0 }),
          ]),
        }),
      }) satisfies StrategyContentV1;

    const onlyMoved = await deriveStrategyAgentConfirmedGroundingV1({
      baseContent: base,
      baseGrounding,
      editedContent: moved(typescriptDepth.description),
      memberMessage: "Drop the platform leadership criterion.",
    });
    expect(onlyMoved.ok).toBe(true);
    if (!onlyMoved.ok) return;
    expect(onlyMoved.value.entries).toEqual(grounding.entries);

    const movedAndChanged = await deriveStrategyAgentConfirmedGroundingV1({
      baseContent: base,
      baseGrounding,
      editedContent: moved("Require exceptional TypeScript depth."),
      memberMessage: "Drop leadership and raise the TypeScript bar.",
    });
    expect(movedAndChanged.ok).toBe(true);
    if (!movedAndChanged.ok) return;
    expect(
      movedAndChanged.value.entries.find(
        (entry) => entry.itemKey === "typescript_depth",
      )?.sources,
    ).toEqual([
      expect.objectContaining({
        contentChecksum: await checksumStrategyAgentMemberMessage(
          "Drop leadership and raise the TypeScript bar.",
        ),
        sourceKey: strategyAgentMemberMessageSourceKey,
        sourceKind: "member_message",
      }),
    ]);
  });
});
