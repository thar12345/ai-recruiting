import { createHash } from "node:crypto";

import {
  strategyAgentBusinessDataEnvelope,
  strategyGenerationMappingContractId,
  strategyPromptTemplateMaximumCodePoints,
  type ExactStrategyAgentInput,
} from "@provena/application";
import {
  canonicalStrategyAgentHistoryJson,
  canonicalStrategyContentJson,
  canonicalStrategyGroundingJson,
  canonicalStrategyJson,
  measureStrategyAgentInput,
  type StrategyAgentHistoryManifestV1,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  createStrategyAgentRepository,
  type StrategyAgentQueryExecutor,
} from "../src/strategy-agent-repository.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  aiRun: "00000000-0000-4000-8000-000000000113",
  company: "00000000-0000-4000-8000-000000000201",
  companyBrain: "00000000-0000-4000-8000-000000000202",
  companyBrainVersion: "00000000-0000-4000-8000-000000000203",
  conversation: "00000000-0000-4000-8000-000000000301",
  correlation: "00000000-0000-4000-8000-000000000302",
  feedback: "00000000-0000-4000-8000-000000000303",
  idempotency: "00000000-0000-4000-8000-000000000304",
  job: "00000000-0000-4000-8000-000000000401",
  memberMessage: "00000000-0000-4000-8000-000000000402",
  assistantMessage: "00000000-0000-4000-8000-000000000403",
  outbox: "00000000-0000-4000-8000-000000000404",
  prompt: "00000000-0000-4000-8000-000000000405",
  proposal: "00000000-0000-4000-8000-000000000406",
  role: "00000000-0000-4000-8000-000000000501",
  roleBrain: "00000000-0000-4000-8000-000000000502",
  roleBrainVersion: "00000000-0000-4000-8000-000000000503",
  strategy: "00000000-0000-4000-8000-000000000601",
  strategyVersion: "00000000-0000-4000-8000-000000000602",
  nextStrategyVersion: "00000000-0000-4000-8000-000000000603",
  claim: "00000000-0000-4000-8000-000000000701",
});

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

const roleText = "TypeScript is required.";
const roleTextChecksum = sha256(roleText);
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
});
const proposalFiltersV2 = Object.freeze({
  ...content.filters,
  schemaVersion: 2 as const,
});

const grounding = Object.freeze({
  entries: Object.freeze([
    Object.freeze({
      block: "filters" as const,
      itemKey: "typescript",
      sources: Object.freeze([
        Object.freeze({
          contentChecksum: roleTextChecksum,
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
          contentChecksum: roleTextChecksum,
          sourceKey: "role_source_001",
          sourceKind: "role_brain_item" as const,
        }),
      ]),
    }),
  ]),
  schemaVersion: 1 as const,
});

async function exactInput(): Promise<ExactStrategyAgentInput> {
  const contentChecksum = sha256(
    canonicalStrategyContentJson(content, strategyGenerationMappingContractId),
  );
  const groundingChecksum = sha256(canonicalStrategyGroundingJson(grounding));
  const messages = Object.freeze([
    Object.freeze({
      aiRunId: null,
      assistantKind: null,
      content: "Explain the TypeScript requirement.",
      id: ids.memberMessage,
      memberId: ids.actorMember,
      messageRole: "member" as const,
      refusalTopic: null,
      sequenceNumber: 1,
      sources: Object.freeze([]),
      warningCode: null,
    }),
  ]);
  const strategyVersions = Object.freeze([
    Object.freeze({
      changeReason: null,
      contentChecksum,
      createdByMemberId: null,
      creationChannel: "brain_generation" as const,
      groundingChecksum,
      id: ids.strategyVersion,
      initiatedByMemberId: ids.actorMember,
      parentVersionId: null,
      readableDiff: null,
      sources: Object.freeze(
        grounding.entries.map((entry) =>
          Object.freeze({
            block: entry.block,
            contentChecksum: roleTextChecksum,
            itemKey: entry.itemKey,
            sourceKey: "role_source_001",
            sourceKind: "role_brain_item" as const,
            sourceOrdinal: 0,
          }),
        ),
      ),
      versionNumber: 1,
    }),
  ]);
  const manifest = Object.freeze({
    conversationId: ids.conversation,
    messageHistoryThroughSequenceNumber: 1,
    messages,
    schemaVersion: 1 as const,
    strategyHistoryThroughVersionNumber: 1,
    strategyId: ids.strategy,
    strategyVersions,
  }) satisfies StrategyAgentHistoryManifestV1;
  const manifestChecksum = sha256(canonicalStrategyAgentHistoryJson(manifest));
  const input = Object.freeze({
    asOfDate: "2026-09-04",
    company: Object.freeze({ id: ids.company, name: "Example" }),
    companyBrain: Object.freeze({
      coverage: Object.freeze({
        competitor: "unknown" as const,
        selling_point: "unknown" as const,
        stage_and_funding: "unknown" as const,
        talent_source: "unknown" as const,
        what_they_do: "unknown" as const,
      }),
      id: ids.companyBrain,
      items: Object.freeze([]),
      versionId: ids.companyBrainVersion,
      versionNumber: 1,
    }),
    conversation: Object.freeze({
      id: ids.conversation,
      messageHistoryThroughSequenceNumber: 1,
      messages,
    }),
    history: Object.freeze({
      canonicalCodePointCount: 0,
      canonicalUtf8ByteCount: 0,
      manifestChecksum,
      strategyHistoryThroughVersionNumber: 1,
      strategyVersions,
    }),
    prompt: Object.freeze({
      id: ids.prompt,
      model: "unavailable-until-p5",
      outputSchema: Object.freeze({}),
      schemaHash: "d".repeat(64),
      schemaVersion: 1 as const,
      template: "Use only supplied facts.",
    }),
    role: Object.freeze({ id: ids.role, title: "Software Engineer" }),
    roleBrain: Object.freeze({
      coverage: Object.freeze({
        anti_pattern: "not_covered" as const,
        location_rule: "not_covered" as const,
        must_have: "covered" as const,
        nice_to_have: "not_covered" as const,
        salary_band: "not_covered" as const,
        selling_point: "not_covered" as const,
        seniority: "not_covered" as const,
        target_background: "not_covered" as const,
        target_company: "not_covered" as const,
      }),
      id: ids.roleBrain,
      items: Object.freeze([
        Object.freeze({
          contentChecksum: roleTextChecksum,
          coordinates: null,
          ordinal: 0,
          section: "must_have" as const,
          sourceKey: "role_source_001",
          text: roleText,
        }),
      ]),
      versionId: ids.roleBrainVersion,
      versionNumber: 1,
    }),
    schemaVersion: 1 as const,
    strategy: Object.freeze({
      content,
      contentChecksum,
      grounding,
      groundingChecksum,
      id: ids.strategy,
      mappingContractId: strategyGenerationMappingContractId,
      rootLockVersion: 1,
      versionId: ids.strategyVersion,
      versionNumber: 1,
    }),
  }) satisfies ExactStrategyAgentInput;
  const measurement = measureStrategyAgentInput(
    strategyAgentBusinessDataEnvelope(input),
    { messageCount: 1, strategyVersionCount: 1 },
  );
  return Object.freeze({
    ...input,
    history: Object.freeze({
      ...input.history,
      canonicalCodePointCount: measurement.canonicalCodePointCount,
      canonicalUtf8ByteCount: measurement.canonicalUtf8ByteCount,
    }),
  });
}

const command = Object.freeze({
  actorAuthUserId: ids.actorAuth,
  actorMemberId: ids.actorMember,
  correlationId: ids.correlation,
  expectedCompanyBrainVersionId: ids.companyBrainVersion,
  expectedContentChecksum: "a".repeat(64),
  expectedCurrentVersionId: ids.strategyVersion,
  expectedRoleBrainVersionId: ids.roleBrainVersion,
  expectedRootLockVersion: 1,
  idempotencyKey: ids.idempotency,
  roleId: ids.role,
});

const created = Object.freeze({
  attemptNumber: 1,
  companyId: ids.company,
  conversationId: ids.conversation,
  correlationId: ids.correlation,
  jobId: ids.job,
  memberMessageId: ids.memberMessage,
  outcome: "created" as const,
  outboxEventId: ids.outbox,
  replayed: false,
  roleId: ids.role,
  strategyId: ids.strategy,
});

describe("Strategy agent database repository", () => {
  it("calls the exact submit and retry ABIs and maps durable results", async () => {
    const execute = vi
      .fn<StrategyAgentQueryExecutor>()
      .mockResolvedValueOnce([created])
      .mockResolvedValueOnce([
        { ...created, attemptNumber: 2, outcome: "replayed", replayed: true },
      ]);
    const repository = createStrategyAgentRepository(execute);
    await expect(
      repository.submitMessage({
        ...command,
        conversationId: null,
        message: "Explain the TypeScript requirement.",
      }),
    ).resolves.toEqual(created);
    await expect(
      repository.retryTurn({ ...command, terminalJobId: ids.job }),
    ).resolves.toEqual({
      ...created,
      attemptNumber: 2,
      outcome: "replayed",
      replayed: true,
    });
    const submitSql = execute.mock.calls[0]?.[0].join("?");
    const retrySql = execute.mock.calls[1]?.[0].join("?");
    expect(submitSql).toContain("private.submit_strategy_agent_message");
    expect(submitSql).toContain("?::pg_catalog.int8");
    expect(retrySql).toContain("private.retry_strategy_agent_turn");
    expect(execute.mock.calls[1]?.slice(1)).toContain(ids.job);
  });

  it("maps strict rejection and confirmation shapes", async () => {
    const execute = vi
      .fn<StrategyAgentQueryExecutor>()
      .mockResolvedValueOnce([
        {
          outcome: "rejected",
          proposalId: ids.proposal,
          proposalStatus: "rejected",
          replayed: false,
          strategyId: ids.strategy,
        },
      ])
      .mockResolvedValueOnce([
        {
          contentChecksum: "b".repeat(64),
          feedbackEventId: ids.feedback,
          groundingChecksum: "c".repeat(64),
          outcome: "confirmed",
          proposalId: ids.proposal,
          proposalStatus: "confirmed",
          replayed: false,
          strategyId: ids.strategy,
          strategyRootLockVersion: 2n,
          strategyVersionId: ids.nextStrategyVersion,
          strategyVersionNumber: 2,
        },
      ]);
    const repository = createStrategyAgentRepository(execute);
    const proposalBase = {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      correlationId: ids.correlation,
      idempotencyKey: ids.idempotency,
      proposalChecksum: "e".repeat(64),
      proposalId: ids.proposal,
      roleId: ids.role,
    };
    await expect(repository.reject(proposalBase)).resolves.toMatchObject({
      outcome: "rejected",
      proposalId: ids.proposal,
    });
    await expect(
      repository.confirm({
        ...proposalBase,
        expectedContentChecksum: "a".repeat(64),
        expectedCurrentVersionId: ids.strategyVersion,
        expectedRootLockVersion: 1,
        warningAcknowledged: true,
      }),
    ).resolves.toMatchObject({
      outcome: "confirmed",
      strategyRootLockVersion: 2,
      strategyVersionId: ids.nextStrategyVersion,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.reject_strategy_change_proposal",
    );
    expect(execute.mock.calls[1]?.[0].join("?")).toContain(
      "private.confirm_strategy_change_proposal",
    );
  });

  it("maps the protected conversation including durable proposal origin", async () => {
    const diff = Object.freeze({
      changedBlocks: ["filters"],
      schemaVersion: 1,
    });
    const conversationJson = {
      companyId: ids.company,
      conversationId: ids.conversation,
      messages: [
        {
          assistantKind: null,
          content: "Explain the TypeScript requirement.",
          createdAt: "2026-09-04T10:00:00.000Z",
          id: ids.memberMessage,
          memberId: ids.actorMember,
          messageRole: "member",
          proposal: null,
          refusalTopic: null,
          sequenceNumber: 1,
          sources: [],
          turn: {
            attemptNumber: 1,
            errorCode: null,
            executionAttemptCount: 1,
            jobId: ids.job,
            retryEligible: false,
            status: "succeeded",
          },
          warningCode: null,
        },
        {
          assistantKind: "proposed_change",
          content: "I propose updating Filters.",
          createdAt: "2026-09-04T10:01:00.000Z",
          id: ids.assistantMessage,
          memberId: null,
          messageRole: "assistant",
          proposal: {
            appliedStrategyVersionId: null,
            appliedStrategyVersionNumber: null,
            baseCriteria: null,
            baseFilters: content.filters,
            baseStrategyVersionId: ids.strategyVersion,
            baseVersionNumber: 1,
            changedBlocks: ["filters"],
            criteria: null,
            derivedStale: false,
            diffChecksum: sha256(canonicalStrategyJson(diff)),
            filters: content.filters,
            id: ids.proposal,
            originatingMemberMessage: "Explain the TypeScript requirement.",
            originatingMemberMessageId: ids.memberMessage,
            persistedStatus: "pending",
            proposalChecksum: "e".repeat(64),
            readableDiff: diff,
            requiresWarningAcknowledgement: false,
            resolutionCode: null,
            resolvedAt: null,
            status: "pending",
          },
          refusalTopic: null,
          sequenceNumber: 2,
          sources: [
            {
              claimKey: "proposal_summary",
              contentChecksum: roleTextChecksum,
              sourceKey: "role_source_001",
              sourceKind: "role_brain_item",
              sourceOrdinal: 0,
            },
          ],
          turn: null,
          warningCode: null,
        },
      ],
      nextCursor: null,
      promptAvailable: true,
      roleId: ids.role,
      schemaVersion: 1,
      strategyId: ids.strategy,
    };
    const execute = vi
      .fn<StrategyAgentQueryExecutor>()
      .mockResolvedValue([{ conversationJson, outcome: "ready" }]);
    const result = await createStrategyAgentRepository(
      execute,
    ).loadConversation({
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      beforeMessageId: null,
      beforeSequenceNumber: null,
      roleId: ids.role,
    });
    expect(result).toMatchObject({
      conversation: {
        messages: [
          {},
          {
            proposal: {
              baseFilters: content.filters,
              originatingMemberMessageId: ids.memberMessage,
              originatingMemberMessage: "Explain the TypeScript requirement.",
            },
          },
        ],
        promptAvailable: true,
      },
      outcome: "ready",
    });
    if (result.outcome !== "ready") throw new Error("invalid fixture");
    expect(result.conversation.messages[0]?.createdAt).toBeInstanceOf(Date);
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.load_role_strategy_conversation",
    );

    const persistedProposal = conversationJson.messages[1]?.proposal;
    if (persistedProposal === null || persistedProposal === undefined) {
      throw new Error("invalid fixture");
    }
    const v2ProposalConversation = {
      ...conversationJson,
      messages: [
        conversationJson.messages[0]!,
        {
          ...conversationJson.messages[1]!,
          proposal: {
            ...persistedProposal,
            baseFilters: proposalFiltersV2,
            filters: proposalFiltersV2,
          },
        },
      ],
    };
    await expect(
      createStrategyAgentRepository(
        vi
          .fn()
          .mockResolvedValue([
            { conversationJson: v2ProposalConversation, outcome: "ready" },
          ]),
      ).loadConversation({
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      conversation: {
        messages: [
          {},
          {
            proposal: {
              baseFilters: { schemaVersion: 2 },
              filters: { schemaVersion: 2 },
            },
          },
        ],
      },
      outcome: "ready",
    });

    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([
          {
            conversationJson: {
              ...v2ProposalConversation,
              messages: [
                v2ProposalConversation.messages[0]!,
                {
                  ...v2ProposalConversation.messages[1]!,
                  proposal: {
                    ...v2ProposalConversation.messages[1]!.proposal,
                    baseFilters: content.filters,
                  },
                },
              ],
            },
            outcome: "ready",
          },
        ]),
      ).loadConversation({
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: ids.role,
      }),
    ).rejects.toThrow("Strategy agent database unavailable.");

    const derivedStaleConversation = {
      ...conversationJson,
      messages: [
        conversationJson.messages[0]!,
        {
          ...conversationJson.messages[1]!,
          proposal: {
            ...persistedProposal,
            derivedStale: true,
            persistedStatus: "pending",
            resolutionCode: "base_stale",
            status: "stale",
          },
        },
      ],
    };
    await expect(
      createStrategyAgentRepository(
        vi
          .fn()
          .mockResolvedValue([
            { conversationJson: derivedStaleConversation, outcome: "ready" },
          ]),
      ).loadConversation({
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      conversation: {
        messages: [
          {},
          {
            proposal: {
              derivedStale: true,
              persistedStatus: "pending",
              resolutionCode: "base_stale",
              resolvedAt: null,
              status: "stale",
            },
          },
        ],
      },
      outcome: "ready",
    });

    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([
          {
            conversationJson: {
              ...conversationJson,
              messages: [
                conversationJson.messages[0]!,
                {
                  ...conversationJson.messages[1]!,
                  proposal: {
                    ...persistedProposal,
                    baseCriteria: content.criteria,
                  },
                },
              ],
            },
            outcome: "ready",
          },
        ]),
      ).loadConversation({
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: ids.role,
      }),
    ).rejects.toThrow("Strategy agent database unavailable.");
  });

  it("enforces assistant text and source-list bounds on conversation reads", async () => {
    const conversationRows = (
      assistantContent: string,
      assistantSources: readonly Record<string, unknown>[] = [],
    ) => [
      {
        conversationJson: {
          companyId: ids.company,
          conversationId: ids.conversation,
          messages: [
            {
              assistantKind: null,
              content: "Explain the TypeScript requirement.",
              createdAt: "2026-09-04T10:00:00.000Z",
              id: ids.memberMessage,
              memberId: ids.actorMember,
              messageRole: "member",
              proposal: null,
              refusalTopic: null,
              sequenceNumber: 1,
              sources: [],
              turn: {
                attemptNumber: 1,
                errorCode: null,
                executionAttemptCount: 1,
                jobId: ids.job,
                retryEligible: false,
                status: "succeeded",
              },
              warningCode: null,
            },
            {
              assistantKind:
                assistantSources.length === 0
                  ? "out_of_scope_refusal"
                  : "grounded_explanation",
              content: assistantContent,
              createdAt: "2026-09-04T10:01:00.000Z",
              id: ids.assistantMessage,
              memberId: null,
              messageRole: "assistant",
              proposal: null,
              refusalTopic: assistantSources.length === 0 ? "unrelated" : null,
              sequenceNumber: 2,
              sources: assistantSources,
              turn: null,
              warningCode: null,
            },
          ],
          nextCursor: null,
          promptAvailable: false,
          roleId: ids.role,
          schemaVersion: 1,
          strategyId: ids.strategy,
        },
        outcome: "ready",
      },
    ];
    const query = {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      beforeMessageId: null,
      beforeSequenceNumber: null,
      roleId: ids.role,
    };

    const cancelledRows = conversationRows("The prior turn was cancelled.");
    const cancelledTurn = cancelledRows[0]!.conversationJson.messages[0]!.turn!;
    cancelledTurn.errorCode = "requester_revoked";
    cancelledTurn.retryEligible = true;
    cancelledTurn.status = "cancelled";
    const cancelledResult = await createStrategyAgentRepository(
      vi.fn().mockResolvedValue(cancelledRows),
    ).loadConversation(query);
    expect(cancelledResult).toMatchObject({ outcome: "ready" });
    if (cancelledResult.outcome === "ready") {
      expect(cancelledResult.conversation.messages[0]?.turn).toMatchObject({
        errorCode: "requester_revoked",
        retryEligible: true,
      });
    }

    cancelledTurn.attemptNumber = 3;
    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue(cancelledRows),
      ).loadConversation(query),
    ).rejects.toThrow("Strategy agent database unavailable.");

    cancelledTurn.attemptNumber = 1;
    cancelledTurn.errorCode = "stale_input";
    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue(cancelledRows),
      ).loadConversation(query),
    ).rejects.toThrow("Strategy agent database unavailable.");

    await expect(
      createStrategyAgentRepository(
        vi
          .fn()
          .mockResolvedValue(conversationRows("Keep the joiner:\u200Dhere.")),
      ).loadConversation(query),
    ).resolves.toMatchObject({ outcome: "ready" });

    const warningRows = conversationRows("The request contradicts the Brain.", [
      {
        claimKey: "contradiction",
        contentChecksum: roleTextChecksum,
        sourceKey: "role_source_001",
        sourceKind: "role_brain_item",
        sourceOrdinal: 0,
      },
    ]);
    const warningMessage = warningRows[0]!.conversationJson.messages[1]!;
    warningMessage.assistantKind = "pushback_warning";
    warningMessage.warningCode = "brain_contradiction";
    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue(warningRows),
      ).loadConversation(query),
    ).resolves.toMatchObject({
      conversation: {
        messages: [{}, { proposal: null, warningCode: "brain_contradiction" }],
      },
      outcome: "ready",
    });

    for (const invalidContent of ["Control:\u0007", "Surrogate:\uD800"]) {
      const error = new Error("sanitized unavailable");
      await expect(
        createStrategyAgentRepository(
          vi.fn().mockResolvedValue(conversationRows(invalidContent)),
          () => error,
        ).loadConversation(query),
      ).rejects.toBe(error);
    }

    const crossArraySources = Array.from({ length: 101 }, (_, index) => ({
      claimKey: index === 100 ? "second_claim" : "first_claim",
      contentChecksum: roleTextChecksum,
      sourceKey: "role_source_001",
      sourceKind: "role_brain_item",
      sourceOrdinal: index === 100 ? 0 : index,
    }));
    await expect(
      createStrategyAgentRepository(
        vi
          .fn()
          .mockResolvedValue(
            conversationRows("The grounded answer.", crossArraySources),
          ),
      ).loadConversation(query),
    ).resolves.toMatchObject({ outcome: "ready" });

    const excessiveSources = Array.from({ length: 201 }, (_, index) => ({
      claimKey:
        index < 100
          ? "first_claim"
          : index < 200
            ? "second_claim"
            : "third_claim",
      contentChecksum: roleTextChecksum,
      sourceKey: "role_source_001",
      sourceKind: "role_brain_item",
      sourceOrdinal: index % 100,
    }));
    await expect(
      createStrategyAgentRepository(
        vi
          .fn()
          .mockResolvedValue(
            conversationRows("The grounded answer.", excessiveSources),
          ),
      ).loadConversation(query),
    ).rejects.toThrow("Strategy agent database unavailable.");
  });

  it("strictly maps the checksummed private input and rejects drift", async () => {
    const input = await exactInput();
    const inputEnvelopeChecksum = sha256(
      canonicalStrategyJson(strategyAgentBusinessDataEnvelope(input)),
    );
    const loaded = await createStrategyAgentRepository(
      vi.fn().mockResolvedValue([
        {
          capabilityContext: null,
          capabilityContextChecksum: null,
          inputEnvelopeChecksum,
          inputJson: input,
          outcome: "loaded",
        },
      ]),
    ).loadStrategyAgentInput({ claimToken: ids.claim, jobId: ids.job });
    expect(loaded).toMatchObject({
      input: {
        conversation: { id: ids.conversation },
        strategy: { content, id: ids.strategy },
      },
      outcome: "loaded",
    });
    // Drift is refused as a closed outcome the worker fails the turn with,
    // because every retry would refuse the same claimed input.
    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([
          {
            capabilityContext: null,
            capabilityContextChecksum: null,
            inputJson: {
              ...input,
              history: {
                ...input.history,
                canonicalUtf8ByteCount:
                  input.history.canonicalUtf8ByteCount + 1,
              },
            },
            inputEnvelopeChecksum,
            outcome: "loaded",
          },
        ]),
      ).loadStrategyAgentInput({ claimToken: ids.claim, jobId: ids.job }),
    ).resolves.toEqual({ outcome: "input_invalid" });

    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([
          {
            capabilityContext: null,
            capabilityContextChecksum: null,
            inputEnvelopeChecksum: "f".repeat(64),
            inputJson: input,
            outcome: "loaded",
          },
        ]),
      ).loadStrategyAgentInput({ claimToken: ids.claim, jobId: ids.job }),
    ).resolves.toEqual({ outcome: "input_invalid" });

    const withTemplate = (template: string) =>
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([
          {
            capabilityContext: null,
            capabilityContextChecksum: null,
            inputEnvelopeChecksum,
            inputJson: { ...input, prompt: { ...input.prompt, template } },
            outcome: "loaded",
          },
        ]),
      ).loadStrategyAgentInput({ claimToken: ids.claim, jobId: ids.job });
    await expect(
      withTemplate("r".repeat(strategyPromptTemplateMaximumCodePoints)),
    ).resolves.toMatchObject({ outcome: "loaded" });
    await expect(
      withTemplate("r".repeat(strategyPromptTemplateMaximumCodePoints + 1)),
    ).resolves.toEqual({ outcome: "input_invalid" });
  });

  it("maps claim, completion, failure, heartbeat, and dead-letter ABIs", async () => {
    const execute = vi
      .fn<StrategyAgentQueryExecutor>()
      .mockResolvedValueOnce([
        {
          aiRunId: ids.aiRun,
          assistantMessageId: null,
          errorCode: null,
          executionAttemptNumber: 1,
          jobId: ids.job,
          outcome: "claimed",
          proposalId: null,
          terminalStatus: null,
        },
      ])
      .mockResolvedValueOnce([
        {
          assistantMessageId: ids.assistantMessage,
          assistantSequenceNumber: 2,
          outcome: "created",
          proposalId: null,
          proposalStatus: null,
          sourceCount: 1,
        },
      ])
      .mockResolvedValueOnce([
        { jobStatus: "pending", outcome: "retry_scheduled" },
      ])
      .mockResolvedValueOnce([{ outcome: "extended" }])
      .mockResolvedValueOnce([{ outcome: "finalized" }]);
    const repository = createStrategyAgentRepository(execute);
    const workflow = {
      correlationId: ids.correlation,
      jobId: ids.job,
      outboxEventId: ids.outbox,
      workflowRunId: "run_synthetic",
    };
    await expect(
      repository.claimStrategyAgentTurn({
        ...workflow,
        claimToken: ids.claim,
        leaseSeconds: 120,
      }),
    ).resolves.toMatchObject({ outcome: "claimed" });
    await expect(
      repository.completeStrategyAgentTurn({
        aiRunId: ids.aiRun,
        claimToken: ids.claim,
        diffChecksum: null,
        inputTokenCount: 3,
        jobId: ids.job,
        output: {
          kind: "grounded_explanation",
          message: "The requirement comes from the Role Brain.",
          proposal: null,
          schemaVersion: 1,
          sources: [
            {
              claimKey: "explanation",
              sourceKey: "role_source_001",
              sourceKind: "role_brain_item",
            },
          ],
        },
        outputTokenCount: 4,
        proposalChecksum: null,
        providerResponseId: "synthetic-response",
        usageMeasurementStatus: "reported",
      }),
    ).resolves.toMatchObject({ outcome: "created", sourceCount: 1 });
    await expect(
      repository.failStrategyAgentTurn({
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
    await expect(
      repository.heartbeatStrategyAgentTurn({
        claimToken: ids.claim,
        jobId: ids.job,
        leaseSeconds: 120,
      }),
    ).resolves.toEqual({ outcome: "extended" });
    await expect(
      repository.deadLetterStrategyAgentTurn(workflow),
    ).resolves.toEqual({ outcome: "finalized" });
    const sql = execute.mock.calls.map((call) => call[0].join("?"));
    expect(sql[0]).toContain("private.claim_strategy_agent_turn");
    expect(sql[1]).toContain("private.complete_strategy_agent_turn");
    expect(sql[2]).toContain("private.fail_strategy_agent_turn");
    expect(sql[3]).toContain("private.heartbeat_strategy_agent_turn");
    expect(sql[4]).toContain("private.dead_letter_strategy_agent_turn");
  });

  it("accepts an agent workflow redelivery after its assistant result succeeded", async () => {
    const execute = vi.fn<StrategyAgentQueryExecutor>().mockResolvedValue([
      {
        jobStatus: "succeeded",
        outcome: "already_terminal",
        versionId: null,
      },
    ]);

    await expect(
      createStrategyAgentRepository(execute).registerStrategyWorkflowRun({
        correlationId: ids.correlation,
        jobId: ids.job,
        outboxEventId: ids.outbox,
        workflowRunId: "run_synthetic",
      }),
    ).resolves.toEqual({
      jobStatus: "succeeded",
      outcome: "already_terminal",
      versionId: null,
    });
    expect(execute.mock.calls[0]?.[0].join("?")).toContain(
      "private.register_strategy_workflow_run",
    );
  });

  it("fails closed on malformed protected rows and invalid local commands", async () => {
    const error = new Error("sanitized unavailable");
    await expect(
      createStrategyAgentRepository(
        vi.fn().mockResolvedValue([{ ...created, extra: "unsafe" }]),
        () => error,
      ).submitMessage({
        ...command,
        conversationId: null,
        message: "Explain the TypeScript requirement.",
      }),
    ).rejects.toBe(error);
    const execute = vi.fn();
    await expect(
      createStrategyAgentRepository(execute).retryTurn({
        ...command,
        expectedRootLockVersion: -1,
        terminalJobId: ids.job,
      }),
    ).rejects.toThrow("Strategy agent database unavailable.");
    expect(execute).not.toHaveBeenCalled();
  });
});
