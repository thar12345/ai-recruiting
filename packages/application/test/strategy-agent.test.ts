import { strategyCrustdataMappingContractId } from "@provena/contracts";
import {
  checksumStrategyAgentHistoryV1,
  checksumStrategyContentV1,
  checksumStrategyGroundingV1,
  measureStrategyAgentInput,
  type StrategyAgentHistoryManifestV1,
  type StrategyContentV1,
  type StrategyGroundingManifestV1,
} from "@provena/domain";
import { describe, expect, it, vi } from "vitest";

import {
  confirmStrategyChangeProposal,
  loadStrategyConversation,
  runStrategyAgent,
  strategyAgentBusinessDataEnvelope,
  strategyAgentErrorIsRetryable,
  submitStrategyAgentMessage,
  type ExactStrategyAgentInput,
  type StrategyAgent,
  type StrategyAgentCommandStore,
  type StrategyAgentStore,
  type StrategyAgentProposalCommandStore,
  type StrategyConversationReadStore,
} from "../src/index.js";

const ids = Object.freeze({
  actorAuth: "00000000-0000-4000-8000-000000000111",
  actorMember: "00000000-0000-4000-8000-000000000112",
  aiRun: "00000000-0000-4000-8000-000000000901",
  company: "00000000-0000-4000-8000-000000000401",
  companyBrain: "00000000-0000-4000-8000-000000000501",
  companyBrainVersion: "00000000-0000-4000-8000-000000000502",
  conversation: "00000000-0000-4000-8000-000000000806",
  correlation: "00000000-0000-4000-8000-000000000801",
  feedback: "00000000-0000-4000-8000-000000000810",
  idempotency: "00000000-0000-4000-8000-000000000802",
  job: "00000000-0000-4000-8000-000000000803",
  memberMessage: "00000000-0000-4000-8000-000000000807",
  outbox: "00000000-0000-4000-8000-000000000804",
  prompt: "00000000-0000-4000-8000-000000000805",
  proposal: "00000000-0000-4000-8000-000000000808",
  role: "00000000-0000-4000-8000-000000000301",
  roleBrain: "00000000-0000-4000-8000-000000000601",
  roleBrainVersion: "00000000-0000-4000-8000-000000000602",
  strategy: "00000000-0000-4000-8000-000000000701",
  version: "00000000-0000-4000-8000-000000000702",
  versionTwo: "00000000-0000-4000-8000-000000000809",
});

const content = Object.freeze({
  criteria: Object.freeze({
    items: Object.freeze([
      Object.freeze({
        description: "Prioritize strong TypeScript experience.",
        effect: "positive" as const,
        hardConstraintFilterIds: Object.freeze([]),
        id: "typescript_depth",
        label: "TypeScript depth",
        magnitude: 2 as const,
        ordinal: 0,
        weightLabel: "medium" as const,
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

async function exactInput(): Promise<ExactStrategyAgentInput> {
  const [contentChecksum, groundingChecksum] = await Promise.all([
    checksumStrategyContentV1(content, strategyCrustdataMappingContractId),
    checksumStrategyGroundingV1(grounding),
  ]);
  const messages = Object.freeze([
    Object.freeze({
      aiRunId: null,
      assistantKind: null,
      content: "Raise the TypeScript bar.",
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
      id: ids.version,
      initiatedByMemberId: ids.actorMember,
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
        Object.freeze({
          block: "criteria" as const,
          contentChecksum: "a".repeat(64),
          itemKey: "typescript_depth",
          sourceKey: "role_source_001",
          sourceKind: "role_brain_item" as const,
          sourceOrdinal: 0,
        }),
      ]),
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
  const manifestChecksum = await checksumStrategyAgentHistoryV1(manifest);
  const input = Object.freeze({
    asOfDate: "2026-09-04",
    company: Object.freeze({ id: ids.company, name: "Example" }),
    companyBrain: Object.freeze({
      coverage: Object.freeze({
        competitor: "unknown" as const,
        selling_point: "unknown" as const,
        stage_and_funding: "unknown" as const,
        talent_source: "unknown" as const,
        what_they_do: "supported" as const,
      }),
      id: ids.companyBrain,
      items: Object.freeze([
        Object.freeze({
          contentChecksum: "b".repeat(64),
          coordinates: null,
          ordinal: 0,
          section: "what_they_do" as const,
          sourceKey: "company_source_001",
          text: "Builds synthetic software.",
        }),
      ]),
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
      outputSchema: {},
      schemaHash: "c".repeat(64),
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
          contentChecksum: "a".repeat(64),
          coordinates: null,
          ordinal: 0,
          section: "must_have" as const,
          sourceKey: "role_source_001",
          text: "TypeScript is required.",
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
      mappingContractId: strategyCrustdataMappingContractId,
      rootLockVersion: 1,
      versionId: ids.version,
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

function workerStore(input: ExactStrategyAgentInput) {
  const complete = vi.fn().mockResolvedValue({
    assistantMessageId: "00000000-0000-4000-8000-000000000811",
    assistantSequenceNumber: 2,
    outcome: "created",
    proposalId: ids.proposal,
    proposalStatus: "pending",
    sourceCount: 2,
  });
  const fail = vi.fn().mockResolvedValue({
    jobStatus: "failed",
    outcome: "failed",
  });
  const value: StrategyAgentStore = {
    claimStrategyAgentTurn: vi.fn().mockResolvedValue({
      claim: { aiRunId: ids.aiRun, executionAttemptNumber: 1, jobId: ids.job },
      outcome: "claimed",
    }),
    completeStrategyAgentTurn: complete,
    deadLetterStrategyAgentTurn: vi.fn().mockResolvedValue({
      outcome: "finalized",
    }),
    failStrategyAgentTurn: fail,
    heartbeatStrategyAgentTurn: vi.fn().mockResolvedValue({
      outcome: "extended",
    }),
    loadStrategyAgentInput: vi.fn().mockResolvedValue({
      input,
      outcome: "loaded",
    }),
    registerStrategyWorkflowRun: vi.fn().mockResolvedValue({
      jobStatus: "processing",
      outcome: "registered",
      versionId: null,
    }),
  };
  return { complete, fail, value };
}

const runCommand = Object.freeze({
  claimToken: "00000000-0000-4000-8000-000000000812",
  companyId: ids.company,
  correlationId: ids.correlation,
  jobId: ids.job,
  outboxEventId: ids.outbox,
  roleId: ids.role,
  workflowRunId: "workflow-strategy-agent-1",
});

function proposedOutcome(sourceKey = "role_source_001") {
  return Object.freeze({
    kind: "proposed_change" as const,
    message: "I prepared an exact Criteria change for confirmation.",
    proposal: Object.freeze({
      changedBlocks: ["criteria" as const],
      criteria: {
        ...content.criteria,
        items: content.criteria.items.map((criterion) => ({
          ...criterion,
          magnitude: 3 as const,
          weightLabel: "high" as const,
        })),
      },
      filters: null,
      schemaVersion: 1 as const,
      sources: [
        {
          claimKey: "proposed_criteria",
          sourceKey,
          sourceKind: "role_brain_item" as const,
        },
      ],
    }),
    schemaVersion: 1 as const,
    sources: [
      {
        claimKey: "proposal_summary",
        sourceKey,
        sourceKind: "role_brain_item" as const,
      },
    ],
  });
}

describe("Strategy agent application", () => {
  it("projects and measures the exact prompt-free business envelope", async () => {
    const input = await exactInput();
    const envelope = strategyAgentBusinessDataEnvelope(input);
    expect(Object.keys(envelope).sort()).toEqual(
      [
        "asOfDate",
        "company",
        "companyBrain",
        "conversation",
        "history",
        "role",
        "roleBrain",
        "schemaVersion",
        "strategy",
      ].sort(),
    );
    expect(envelope).not.toHaveProperty("prompt");
    expect(envelope.history).not.toHaveProperty("canonicalUtf8ByteCount");
    expect(envelope.history).not.toHaveProperty("canonicalCodePointCount");
    const changedPrompt = {
      ...input,
      prompt: { ...input.prompt, template: "x".repeat(10_000) },
    };
    expect(
      measureStrategyAgentInput(
        strategyAgentBusinessDataEnvelope(changedPrompt),
        {
          messageCount: 1,
          strategyVersionCount: 1,
        },
      ).canonicalUtf8ByteCount,
    ).toBe(input.history.canonicalUtf8ByteCount);
  });

  it("persists a proposal only as a pending assistant result", async () => {
    const input = await exactInput();
    const store = workerStore(input);
    const agent: StrategyAgent = {
      respond: vi.fn().mockResolvedValue({
        inputTokenCount: 12,
        outcome: "succeeded",
        output: proposedOutcome(),
        outputTokenCount: 18,
        providerResponseId: "synthetic-response",
        usageMeasurementStatus: "reported",
      }),
    };
    await expect(
      runStrategyAgent(store.value, agent, runCommand),
    ).resolves.toEqual({
      assistantMessageId: "00000000-0000-4000-8000-000000000811",
      assistantSequenceNumber: 2,
      jobId: ids.job,
      outcome: "completed",
      proposalId: ids.proposal,
      proposalStatus: "pending",
      sourceCount: 2,
    });
    expect(store.complete).toHaveBeenCalledWith(
      expect.objectContaining({
        diffChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
        proposalChecksum: expect.stringMatching(/^[0-9a-f]{64}$/u),
      }),
    );
    expect(store.complete.mock.calls[0]?.[0]).not.toHaveProperty(
      "strategyVersionId",
    );
    expect(store.fail).not.toHaveBeenCalled();
  });

  it("rejects unknown source aliases before completion", async () => {
    const input = await exactInput();
    const store = workerStore(input);
    const agent: StrategyAgent = {
      respond: vi.fn().mockResolvedValue({
        inputTokenCount: 1,
        outcome: "succeeded",
        output: proposedOutcome("unknown_source"),
        outputTokenCount: 1,
        providerResponseId: "synthetic-response",
        usageMeasurementStatus: "reported",
      }),
    };
    await expect(
      runStrategyAgent(store.value, agent, runCommand),
    ).resolves.toMatchObject({
      outcome: "failed",
    });
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "strategy_sources_invalid" }),
    );
    expect(store.complete).not.toHaveBeenCalled();
  });

  it("rejects invalid provider output and never completes it", async () => {
    const input = await exactInput();
    const store = workerStore(input);
    const agent: StrategyAgent = {
      respond: vi.fn().mockResolvedValue({
        inputTokenCount: 1,
        outcome: "succeeded",
        output: { hiddenReasoning: "not a valid outcome" },
        outputTokenCount: 1,
        providerResponseId: null,
        usageMeasurementStatus: "reported",
      }),
    };
    await runStrategyAgent(store.value, agent, runCommand);
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "strategy_output_invalid" }),
    );
    expect(store.complete).not.toHaveBeenCalled();
  });

  it("fails a changed history manifest before invoking the agent", async () => {
    const input = await exactInput();
    const store = workerStore({
      ...input,
      history: { ...input.history, manifestChecksum: "f".repeat(64) },
    });
    const respond = vi.fn();
    await runStrategyAgent(store.value, { respond }, runCommand);
    expect(respond).not.toHaveBeenCalled();
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "history_integrity_failed" }),
    );
  });

  it("fails mismatched persisted input measurements as history corruption", async () => {
    const input = await exactInput();
    const store = workerStore({
      ...input,
      history: {
        ...input.history,
        canonicalUtf8ByteCount: input.history.canonicalUtf8ByteCount + 1,
      },
    });
    const respond = vi.fn();
    await runStrategyAgent(store.value, { respond }, runCommand);
    expect(respond).not.toHaveBeenCalled();
    expect(store.fail).toHaveBeenCalledWith(
      expect.objectContaining({ errorCode: "history_integrity_failed" }),
    );
  });

  it("fails a claimed input the loader refuses with its closed cause before invoking the agent", async () => {
    const store = workerStore(await exactInput());
    vi.mocked(store.value.loadStrategyAgentInput).mockResolvedValue({
      outcome: "input_invalid",
    });
    const respond = vi.fn();

    const result = await runStrategyAgent(store.value, { respond }, runCommand);

    expect(result.outcome).toBe("failed");
    expect(respond).not.toHaveBeenCalled();
    expect(store.fail).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        aiRunId: ids.aiRun,
        errorCode: "strategy_input_invalid",
        jobId: ids.job,
        retryable: false,
      }),
    );
    expect(store.complete).not.toHaveBeenCalled();
  });

  it("keeps retry policy closed", () => {
    expect(strategyAgentErrorIsRetryable("provider_timeout")).toBe(true);
    expect(strategyAgentErrorIsRetryable("provider_rate_limited")).toBe(true);
    expect(strategyAgentErrorIsRetryable("provider_unavailable")).toBe(true);
    expect(strategyAgentErrorIsRetryable("history_integrity_failed")).toBe(
      false,
    );
    expect(strategyAgentErrorIsRetryable("strategy_output_invalid")).toBe(
      false,
    );
  });

  it("normalizes a Member message before the durable command", async () => {
    const submitMessage = vi.fn().mockResolvedValue({
      attemptNumber: 1,
      companyId: ids.company,
      conversationId: ids.conversation,
      correlationId: ids.correlation,
      jobId: ids.job,
      memberMessageId: ids.memberMessage,
      outcome: "created",
      outboxEventId: ids.outbox,
      replayed: false,
      roleId: ids.role,
      strategyId: ids.strategy,
    });
    const store: StrategyAgentCommandStore = {
      retryTurn: vi.fn(),
      submitMessage,
    };
    await submitStrategyAgentMessage(store, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      conversationId: null,
      correlationId: ids.correlation,
      expectedCompanyBrainVersionId: ids.companyBrainVersion,
      expectedContentChecksum: "a".repeat(64),
      expectedCurrentVersionId: ids.version,
      expectedRoleBrainVersionId: ids.roleBrainVersion,
      expectedRootLockVersion: 1,
      idempotencyKey: ids.idempotency,
      message: "  Raise\tTypeScript.  ",
      roleId: ids.role,
    });
    expect(submitMessage).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Raise TypeScript." }),
    );
  });

  it("preserves the persisted prompt availability gate in conversation reads", async () => {
    const store: StrategyConversationReadStore = {
      loadConversation: vi.fn().mockResolvedValue({
        conversation: Object.freeze({
          companyId: ids.company,
          conversationId: null,
          messages: Object.freeze([]),
          nextCursor: null,
          promptAvailable: false,
          roleId: ids.role,
          schemaVersion: 1,
          strategyId: ids.strategy,
        }),
        outcome: "not_started",
      }),
    };

    await expect(
      loadStrategyConversation(store, {
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId: ids.role,
      }),
    ).resolves.toMatchObject({
      conversation: { promptAvailable: false },
      ok: true,
    });
  });

  it("maps no-change confirmation without inventing a Strategy version", async () => {
    const store: StrategyAgentProposalCommandStore = {
      confirm: vi.fn().mockResolvedValue({
        contentChecksum: null,
        feedbackEventId: null,
        groundingChecksum: null,
        outcome: "no_change",
        proposalId: ids.proposal,
        proposalStatus: "no_change",
        replayed: false,
        strategyId: ids.strategy,
        strategyRootLockVersion: null,
        strategyVersionId: null,
        strategyVersionNumber: null,
      }),
      reject: vi.fn(),
    };
    await expect(
      confirmStrategyChangeProposal(store, {
        actorAuthUserId: ids.actorAuth,
        actorMemberId: ids.actorMember,
        correlationId: ids.correlation,
        expectedContentChecksum: "a".repeat(64),
        expectedCurrentVersionId: ids.version,
        expectedRootLockVersion: 1,
        idempotencyKey: ids.idempotency,
        proposalChecksum: "b".repeat(64),
        proposalId: ids.proposal,
        roleId: ids.role,
        warningAcknowledged: false,
      }),
    ).resolves.toMatchObject({
      ok: true,
      outcome: "no_change",
      resolution: { versionId: null },
    });
  });
});
