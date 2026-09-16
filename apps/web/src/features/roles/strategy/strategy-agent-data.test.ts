// @vitest-environment node
vi.mock("@/lib/sourcing-read-diagnostics", () => ({
  sourcingReadReporter: async () => undefined,
}));

import type {
  StrategyConversationSnapshot,
  StrategyWorkspaceSnapshot,
} from "@provena/application";
import {
  strategyFiltersV1Schema,
  type StrategyFiltersV1,
} from "@provena/contracts";
import { renderStrategyFiltersV1 } from "@provena/domain";
import {
  syntheticStrategyContent,
  syntheticStrategyGrounding,
} from "@provena/testkit";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  close: vi.fn(),
  createDatabase: vi.fn(),
  loadConfig: vi.fn(),
  loadConversation: vi.fn(),
  loadWorkspace: vi.fn(),
  redirect: vi.fn(),
  requireActiveMember: vi.fn(),
  webLogger: { error: vi.fn() },
}));

vi.mock("server-only", () => ({}));
vi.mock("@provena/application", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@provena/application")>()),
  loadStrategyConversation: mocks.loadConversation,
  loadStrategyWorkspace: mocks.loadWorkspace,
}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadConfig,
}));
vi.mock("@provena/database", () => ({ createDatabase: mocks.createDatabase }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/observability", () => ({ webLogger: mocks.webLogger }));

import {
  loadStrategyAgentData,
  projectStrategyAgentConversation,
} from "./strategy-agent-data";

const ids = Object.freeze({
  actorAuth: "11111111-1111-4111-8111-111111111111",
  actorMember: "22222222-2222-4222-8222-222222222222",
  company: "33333333-3333-4333-8333-333333333333",
  companyBrain: "44444444-4444-4444-8444-444444444444",
  companyBrainVersion: "55555555-5555-4555-8555-555555555555",
  conversation: "66666666-6666-4666-8666-666666666666",
  job: "77777777-7777-4777-8777-777777777777",
  memberMessage: "88888888-8888-4888-8888-888888888888",
  proposal: "99999999-9999-4999-8999-999999999999",
  role: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  roleBrain: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  roleBrainVersion: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  strategy: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
  strategyVersion: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  strategyVersionAdvanced: "01234567-89ab-4cde-8fab-0123456789ab",
});
const checksum = "a".repeat(64);
const database = Object.freeze({ close: mocks.close });

function filtersWithExcludedTitles(
  values: readonly string[],
): StrategyFiltersV1 {
  return strategyFiltersV1Schema.parse({
    ...syntheticStrategyContent.filters,
    hardConstraints: [
      {
        ...syntheticStrategyContent.filters.hardConstraints[0]!,
        values,
      },
    ],
  });
}

const proposedFilters = filtersWithExcludedTitles([
  "Account Executive",
  "Sales Executive",
]);
const advancedFilters = filtersWithExcludedTitles([
  "Account Executive",
  "Business Development Manager",
  "Sales Executive",
]);

function workspace(
  overrides: Partial<StrategyWorkspaceSnapshot> = {},
): StrategyWorkspaceSnapshot {
  return Object.freeze({
    company: Object.freeze({
      id: ids.company,
      name: "Synthetic Company",
      status: "active",
    }),
    companyBrain: Object.freeze({
      coverageState: "all_supported",
      currentSchemaVersion: 2,
      currentVersionId: ids.companyBrainVersion,
      id: ids.companyBrain,
    }),
    currentVersion: Object.freeze({
      aiRun: null,
      companyBrainVersionId: ids.companyBrainVersion,
      content: syntheticStrategyContent,
      contentChecksum: checksum,
      createdAt: new Date("2026-09-04T12:00:00.000Z"),
      creationChannel: "brain_generation",
      criteriaDisplayText: "Synthetic Criteria",
      criteriaSchemaVersion: 1,
      filtersDisplayText: "Synthetic Filters",
      filtersSchemaVersion: 1,
      grounding: syntheticStrategyGrounding,
      groundingChecksum: "b".repeat(64),
      id: ids.strategyVersion,
      initiatedByMemberId: ids.actorMember,
      mappingContractId: "crust-person-search-2025-11-01.strategy-filters-v1",
      parentVersionId: null,
      reason: null,
      roleBrainVersionId: ids.roleBrainVersion,
      schemaVersion: 2,
      snapshotChecksum: "c".repeat(64),
      versionNumber: 3,
    }),
    generationEligible: false,
    generationRoutePools: null,
    latestApproval: null,
    regenerationReason: null,
    latestGeneration: null,
    role: Object.freeze({
      id: ids.role,
      status: "draft",
      title: "Synthetic Role",
    }),
    roleBrain: Object.freeze({
      currentSchemaVersion: 1,
      currentVersionId: ids.roleBrainVersion,
      id: ids.roleBrain,
      latestApprovedVersionId: ids.roleBrainVersion,
    }),
    state: "generated_unreviewed",
    strategy: Object.freeze({ id: ids.strategy, lockVersion: 4 }),
    unavailableReason: null,
    ...overrides,
  });
}

function workspaceWithCurrentFilters(
  filters: StrategyFiltersV1,
  versionNumber: number,
): StrategyWorkspaceSnapshot {
  const initialVersion = workspace().currentVersion!;
  return workspace({
    currentVersion: Object.freeze({
      ...initialVersion,
      content: Object.freeze({ ...syntheticStrategyContent, filters }),
      id: ids.strategyVersionAdvanced,
      parentVersionId: ids.strategyVersion,
      versionNumber,
    }),
    strategy: Object.freeze({
      id: ids.strategy,
      lockVersion: versionNumber + 1,
    }),
  });
}

function conversation(
  overrides: Partial<StrategyConversationSnapshot> = {},
): StrategyConversationSnapshot {
  return Object.freeze({
    companyId: ids.company,
    conversationId: ids.conversation,
    messages: Object.freeze([
      Object.freeze({
        assistantKind: "proposed_change",
        content: "An exact Filters proposal is ready.",
        createdAt: new Date("2026-09-04T12:01:00.000Z"),
        id: "ffffffff-ffff-4fff-8fff-ffffffffffff",
        memberId: null,
        messageRole: "assistant",
        proposal: Object.freeze({
          appliedStrategyVersionId: null,
          appliedStrategyVersionNumber: null,
          baseCriteria: null,
          baseFilters: syntheticStrategyContent.filters,
          baseStrategyVersionId: ids.strategyVersion,
          baseVersionNumber: 3,
          changedBlocks: Object.freeze(["filters"] as const),
          criteria: null,
          derivedStale: false,
          diffChecksum: "d".repeat(64),
          filters: proposedFilters,
          id: ids.proposal,
          originatingMemberMessage: "Tighten the title filter.",
          originatingMemberMessageId: ids.memberMessage,
          persistedStatus: "pending",
          proposalChecksum: "e".repeat(64),
          readableDiff: Object.freeze({
            changedBlocks: Object.freeze(["filters"] as const),
            schemaVersion: 1,
          }),
          requiresWarningAcknowledgement: false,
          resolutionCode: null,
          resolvedAt: null,
          status: "pending",
        }),
        refusalTopic: null,
        sequenceNumber: 2,
        sources: Object.freeze([
          Object.freeze({
            claimKey: "filter-explanation",
            contentChecksum: checksum,
            sourceKey: "target-title",
            sourceKind: "strategy_item",
            sourceOrdinal: 0,
          }),
        ]),
        turn: Object.freeze({
          attemptNumber: 1,
          errorCode: null,
          executionAttemptCount: 1,
          jobId: ids.job,
          retryEligible: false,
          status: "succeeded",
        }),
        warningCode: null,
      }),
    ]),
    nextCursor: Object.freeze({ id: ids.memberMessage, sequenceNumber: 1 }),
    promptAvailable: true,
    roleId: ids.role,
    schemaVersion: 1,
    strategyId: ids.strategy,
    ...overrides,
  });
}

describe("Strategy agent data", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.close.mockResolvedValue(undefined);
    mocks.createDatabase.mockReturnValue(database);
    mocks.loadConfig.mockReturnValue({ databaseUrl: "postgresql://test-only" });
    mocks.loadWorkspace.mockResolvedValue({ ok: true, workspace: workspace() });
    mocks.loadConversation.mockResolvedValue({
      conversation: conversation(),
      ok: true,
    });
    mocks.redirect.mockImplementation((path: string) => {
      throw new Error(`redirect:${path}`);
    });
    mocks.requireActiveMember.mockResolvedValue({
      authUserId: ids.actorAuth,
      id: ids.actorMember,
    });
  });

  it("loads workspace and conversation through the same active Member pair", async () => {
    const result = await loadStrategyAgentData(ids.role);
    expect(result.status).toBe("ready");
    expect(mocks.loadWorkspace).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      roleId: ids.role,
    });
    expect(mocks.loadConversation).toHaveBeenCalledWith(database, {
      actorAuthUserId: ids.actorAuth,
      actorMemberId: ids.actorMember,
      beforeMessageId: null,
      beforeSequenceNumber: null,
      roleId: ids.role,
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    if (result.status === "ready") {
      expect(result.conversation.messages[0]?.proposal).toMatchObject({
        baseStrategyVersionNumber: 3,
        derivedStale: false,
        originatingMemberMessage: "Tighten the title filter.",
        persistedStatus: "pending",
      });
      expect(result.conversation.messages[0]?.proposal?.diffs[0]).toMatchObject(
        {
          block: "filters",
          before: expect.any(String),
          after: expect.any(String),
        },
      );
      expect(result.conversation.olderCursor).toEqual({
        id: ids.memberMessage,
        sequenceNumber: 1,
      });
    }
  });

  it("projects a not-started conversation as an eligible empty workspace", async () => {
    mocks.loadConversation.mockResolvedValueOnce({
      conversation: conversation({ conversationId: null, messages: [] }),
      ok: true,
    });
    const result = await loadStrategyAgentData(ids.role);
    expect(result).toMatchObject({
      conversation: {
        conversationId: null,
        messages: [],
        submitEligible: true,
      },
      status: "ready",
    });
  });

  it("locks a default conversation when no reviewed agent prompt is active", () => {
    const projected = projectStrategyAgentConversation(
      workspace(),
      conversation({ promptAvailable: false }),
    );
    expect(projected).toMatchObject({
      submitEligible: false,
      unavailableReason: "prompt_unavailable",
    });
  });

  it("keeps active work visible when its pinned prompt is later retired", () => {
    const projected = projectStrategyAgentConversation(
      workspace(),
      conversation({
        promptAvailable: false,
        messages: Object.freeze([
          Object.freeze({
            ...conversation().messages[0]!,
            turn: Object.freeze({
              attemptNumber: 1,
              errorCode: null,
              executionAttemptCount: 1,
              jobId: ids.job,
              retryEligible: false,
              status: "processing",
            }),
          }),
        ]),
      }),
    );
    expect(projected.unavailableReason).toBe("active_work");
  });

  it("suppresses an otherwise retryable terminal turn without an active prompt", () => {
    const projected = projectStrategyAgentConversation(
      workspace(),
      conversation({
        promptAvailable: false,
        messages: Object.freeze([
          Object.freeze({
            ...conversation().messages[0]!,
            turn: Object.freeze({
              attemptNumber: 1,
              errorCode: "provider_not_configured",
              executionAttemptCount: 1,
              jobId: ids.job,
              retryEligible: true,
              status: "failed",
            }),
          }),
        ]),
      }),
    );
    expect(projected).toMatchObject({
      submitEligible: false,
      unavailableReason: "prompt_unavailable",
    });
  });

  it("offers exact retry for a requester-revoked cancelled turn", () => {
    const projected = projectStrategyAgentConversation(
      workspace(),
      conversation({
        messages: Object.freeze([
          Object.freeze({
            ...conversation().messages[0]!,
            turn: Object.freeze({
              attemptNumber: 1,
              errorCode: "requester_revoked",
              executionAttemptCount: 1,
              jobId: ids.job,
              retryEligible: true,
              status: "cancelled",
            }),
          }),
        ]),
      }),
    );
    expect(projected).toMatchObject({
      latestTurn: {
        errorCode: "requester_revoked",
        retryEligible: true,
        status: "cancelled",
      },
      submitEligible: false,
      unavailableReason: "retry_required",
    });
  });

  it("allows a new message after a terminal turn that is not retryable", () => {
    const projected = projectStrategyAgentConversation(
      workspace(),
      conversation({
        messages: Object.freeze([
          Object.freeze({
            ...conversation().messages[0]!,
            turn: Object.freeze({
              attemptNumber: 1,
              errorCode: "invalid_output",
              executionAttemptCount: 1,
              jobId: ids.job,
              retryEligible: false,
              status: "failed",
            }),
          }),
        ]),
      }),
    );
    expect(projected).toMatchObject({
      submitEligible: true,
      unavailableReason: null,
    });
  });

  it("reloads a confirmed proposal with its immutable before-state after Strategy advances", () => {
    const base = conversation().messages[0]!;
    const baseProposal = base.proposal!;
    const projected = projectStrategyAgentConversation(
      workspaceWithCurrentFilters(proposedFilters, 4),
      conversation({
        messages: Object.freeze([
          Object.freeze({
            ...base,
            proposal: Object.freeze({
              ...baseProposal,
              appliedStrategyVersionId: ids.strategyVersionAdvanced,
              appliedStrategyVersionNumber: 4,
              persistedStatus: "confirmed",
              resolutionCode: "member_confirmed",
              resolvedAt: new Date("2026-09-04T12:05:00.000Z"),
              status: "confirmed",
            }),
          }),
        ]),
      }),
    );
    expect(projected.messages[0]?.proposal?.diffs[0]).toEqual({
      after: renderStrategyFiltersV1(proposedFilters),
      before: renderStrategyFiltersV1(syntheticStrategyContent.filters),
      block: "filters",
    });
  });

  it.each([
    [
      "derived",
      Object.freeze({
        derivedStale: true,
        persistedStatus: "pending" as const,
        resolvedAt: null,
      }),
    ],
    [
      "persisted",
      Object.freeze({
        derivedStale: false,
        persistedStatus: "stale" as const,
        resolvedAt: new Date("2026-09-04T12:05:00.000Z"),
      }),
    ],
  ] as const)(
    "reloads a %s stale proposal with its immutable before-state after Strategy changes again",
    (_kind, staleState) => {
      const base = conversation().messages[0]!;
      const baseProposal = base.proposal!;
      const projected = projectStrategyAgentConversation(
        workspaceWithCurrentFilters(advancedFilters, 5),
        conversation({
          messages: Object.freeze([
            Object.freeze({
              ...base,
              proposal: Object.freeze({
                ...baseProposal,
                ...staleState,
                resolutionCode: "base_stale",
                status: "stale",
              }),
            }),
          ]),
        }),
      );
      expect(projected.messages[0]?.proposal).toMatchObject({
        derivedStale: staleState.derivedStale,
        persistedStatus: staleState.persistedStatus,
        status: "stale",
      });
      expect(projected.messages[0]?.proposal?.diffs[0]).toEqual({
        after: renderStrategyFiltersV1(proposedFilters),
        before: renderStrategyFiltersV1(syntheticStrategyContent.filters),
        block: "filters",
      });
      expect(projected.messages[0]?.proposal?.diffs[0]?.before).not.toBe(
        renderStrategyFiltersV1(advancedFilters),
      );
    },
  );

  it("fails closed when a current base pointer disagrees with the immutable base block", () => {
    const base = conversation().messages[0]!;
    expect(() =>
      projectStrategyAgentConversation(
        workspace(),
        conversation({
          messages: Object.freeze([
            Object.freeze({
              ...base,
              proposal: Object.freeze({
                ...base.proposal!,
                baseFilters: advancedFilters,
              }),
            }),
          ]),
        }),
      ),
    ).toThrow("strategy_proposal_diff_base_current_mismatch");
  });

  it("makes stale inputs read-only without dropping persisted messages", () => {
    const staleWorkspace = workspace({
      roleBrain: Object.freeze({
        currentSchemaVersion: 1,
        currentVersionId: "01234567-89ab-4cde-8fab-0123456789ab",
        id: ids.roleBrain,
        latestApprovedVersionId: "01234567-89ab-4cde-8fab-0123456789ab",
      }),
      state: "stale",
    });
    const projected = projectStrategyAgentConversation(
      staleWorkspace,
      conversation(),
    );
    expect(projected.submitEligible).toBe(false);
    expect(projected.unavailableReason).toBe("stale");
    expect(projected.messages).toHaveLength(1);
    expect(projected.messages[0]?.proposal?.diffs[0]?.before).toEqual(
      expect.any(String),
    );
  });

  it("fails closed on cross-Role conversation scope", () => {
    expect(() =>
      projectStrategyAgentConversation(
        workspace(),
        conversation({
          roleId: "01234567-89ab-4cde-8fab-0123456789ab",
        }),
      ),
    ).toThrow("strategy_conversation_scope_mismatch");
  });

  it("closes before redirecting either protected loader's forbidden outcome", async () => {
    mocks.loadConversation.mockResolvedValueOnce({
      error: { code: "strategy_conversation_forbidden", kind: "forbidden" },
      ok: false,
    });
    await expect(loadStrategyAgentData(ids.role)).rejects.toThrow(
      "redirect:/not-authorized",
    );
    expect(mocks.close).toHaveBeenCalledBefore(mocks.redirect);
  });

  it("contains private transport failures to the independent unavailable card", async () => {
    mocks.loadConversation.mockRejectedValueOnce(
      new Error("private database detail"),
    );
    const result = await loadStrategyAgentData(ids.role);
    expect(result).toEqual({
      correlationId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      status: "unavailable",
    });
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.webLogger.error).toHaveBeenCalledWith(
      {
        correlation_id:
          result.status === "unavailable" ? result.correlationId : "",
      },
      "strategy_agent_conversation_load_failed",
    );
  });
});
