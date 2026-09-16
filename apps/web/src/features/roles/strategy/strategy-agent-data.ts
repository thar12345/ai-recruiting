import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import {
  loadStrategyConversation,
  loadStrategyWorkspace,
  type StrategyChangeProposalSnapshot,
  type StrategyConversationMessageSnapshot,
  type StrategyConversationSnapshot,
  type StrategyWorkspaceSnapshot,
} from "@provena/application";
import {
  strategyCriteriaV1Schema,
  strategyFiltersV1Schema,
} from "@provena/contracts";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  canonicalStrategyJson,
  renderStrategyCriteriaV1,
  renderStrategyFiltersV1,
} from "@provena/domain";
import { redirect } from "next/navigation";

import type {
  StrategyAgentConversationCursor,
  StrategyAgentConversationPage,
  StrategyAgentConversationView,
  StrategyAgentMessageView,
  StrategyAgentProposalDiffView,
  StrategyAgentProposalView,
} from "@/features/roles/strategy/strategy-agent-action-state";
import { requireActiveMember } from "@/lib/auth/require-member";
import { webLogger } from "@/observability";

export type StrategyAgentDataState =
  | Readonly<{ conversation: StrategyAgentConversationView; status: "ready" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ correlationId: string; status: "unavailable" }>;

function renderProposalBlock(
  block: "criteria" | "filters",
  canonicalJson: string,
): string {
  const parsed: unknown = JSON.parse(canonicalJson);
  if (block === "filters") {
    return renderStrategyFiltersV1(strategyFiltersV1Schema.parse(parsed));
  }
  return renderStrategyCriteriaV1(strategyCriteriaV1Schema.parse(parsed));
}

function projectProposalDiff(
  workspace: StrategyWorkspaceSnapshot | undefined,
  proposal: StrategyChangeProposalSnapshot,
): readonly StrategyAgentProposalDiffView[] {
  const currentVersion = workspace?.currentVersion;
  return Object.freeze(
    proposal.readableDiff.changedBlocks.map((block) => {
      const proposed =
        block === "filters" ? proposal.filters : proposal.criteria;
      if (proposed === null) {
        throw new TypeError("strategy_proposal_diff_missing_after_block");
      }
      const base =
        block === "filters" ? proposal.baseFilters : proposal.baseCriteria;
      if (base === null) {
        throw new TypeError("strategy_proposal_diff_missing_base_block");
      }
      if (
        currentVersion?.id === proposal.baseStrategyVersionId &&
        currentVersion.content !== null &&
        canonicalStrategyJson(currentVersion.content[block]) !==
          canonicalStrategyJson(base)
      ) {
        throw new TypeError("strategy_proposal_diff_base_current_mismatch");
      }
      return Object.freeze({
        after: renderProposalBlock(block, canonicalStrategyJson(proposed)),
        before: renderProposalBlock(block, canonicalStrategyJson(base)),
        block,
      });
    }),
  );
}

function sameBlocks(
  left: readonly ("criteria" | "filters")[],
  right: readonly ("criteria" | "filters")[],
): boolean {
  return (
    left.length === right.length &&
    left.every((block, index) => block === right[index])
  );
}

function projectProposal(
  workspace: StrategyWorkspaceSnapshot | undefined,
  proposal: StrategyChangeProposalSnapshot,
): StrategyAgentProposalView {
  if (
    !sameBlocks(proposal.changedBlocks, proposal.readableDiff.changedBlocks)
  ) {
    throw new TypeError("strategy_proposal_diff_blocks_mismatch");
  }
  return Object.freeze({
    appliedStrategyVersionId: proposal.appliedStrategyVersionId,
    appliedStrategyVersionNumber: proposal.appliedStrategyVersionNumber,
    baseStrategyVersionId: proposal.baseStrategyVersionId,
    baseStrategyVersionNumber: proposal.baseVersionNumber,
    changedBlocks: proposal.changedBlocks,
    checksum: proposal.proposalChecksum,
    derivedStale: proposal.derivedStale,
    diffs: projectProposalDiff(workspace, proposal),
    id: proposal.id,
    originatingMemberMessage: proposal.originatingMemberMessage,
    originatingMemberMessageId: proposal.originatingMemberMessageId,
    persistedStatus: proposal.persistedStatus,
    requiresWarningAcknowledgement: proposal.requiresWarningAcknowledgement,
    resolutionCode: proposal.resolutionCode,
    resolvedAt: proposal.resolvedAt,
    status: proposal.status,
  });
}

function refusalHelpHref(
  roleId: string,
  topic: StrategyConversationMessageSnapshot["refusalTopic"],
): string | null {
  if (topic === "pipeline_performance") return `/roles/${roleId}`;
  if (topic === "outreach_or_messaging") {
    return `/roles/${roleId}/outreach`;
  }
  return null;
}

function projectMessage(
  roleId: string,
  message: StrategyConversationMessageSnapshot,
  workspace?: StrategyWorkspaceSnapshot,
): StrategyAgentMessageView {
  return Object.freeze({
    assistantKind: message.assistantKind,
    content: message.content,
    createdAt: message.createdAt,
    id: message.id,
    proposal:
      message.proposal === null
        ? null
        : projectProposal(workspace, message.proposal),
    refusalHelp:
      message.refusalTopic === null
        ? null
        : Object.freeze({
            href: refusalHelpHref(roleId, message.refusalTopic),
          }),
    refusalTopic: message.refusalTopic,
    role: message.messageRole,
    sequenceNumber: message.sequenceNumber,
    sources: Object.freeze(
      message.sources.map((source) =>
        Object.freeze({
          claimKey: source.claimKey,
          contentChecksum: source.contentChecksum,
          sourceKey: source.sourceKey,
          sourceKind: source.sourceKind,
          sourceOrdinal: source.sourceOrdinal,
        }),
      ),
    ),
  });
}

function projectCursor(
  cursor: StrategyConversationSnapshot["nextCursor"],
): StrategyAgentConversationCursor | null {
  return cursor === null
    ? null
    : Object.freeze({
        id: cursor.id,
        sequenceNumber: cursor.sequenceNumber,
      });
}

export function projectStrategyAgentConversationPage(
  roleId: string,
  conversation: StrategyConversationSnapshot,
  workspace?: StrategyWorkspaceSnapshot,
): StrategyAgentConversationPage {
  if (conversation.roleId !== roleId) {
    throw new TypeError("strategy_conversation_scope_mismatch");
  }
  return Object.freeze({
    messages: Object.freeze(
      conversation.messages.map((message) =>
        projectMessage(roleId, message, workspace),
      ),
    ),
    olderCursor: projectCursor(conversation.nextCursor),
  });
}

function latestTurn(conversation: StrategyConversationSnapshot | null) {
  if (conversation === null) return null;
  return (
    [...conversation.messages]
      .reverse()
      .find((message) => message.turn !== null)?.turn ?? null
  );
}

function conversationUnavailableReason(
  workspace: StrategyWorkspaceSnapshot,
  conversation: StrategyConversationSnapshot | null,
): StrategyAgentConversationView["unavailableReason"] {
  const version = workspace.currentVersion;
  const turn = latestTurn(conversation);
  if (
    workspace.company.status !== "active" ||
    workspace.role.status === "archived"
  ) {
    return "inactive";
  }
  if (version === null || workspace.strategy === null) {
    return "no_current_strategy";
  }
  if (
    version.schemaVersion !== 2 ||
    version.content === null ||
    version.contentChecksum === null ||
    version.grounding === null ||
    version.groundingChecksum === null
  ) {
    return "unsupported_strategy";
  }
  if (
    version.roleBrainVersionId !== workspace.roleBrain.currentVersionId ||
    version.companyBrainVersionId !== workspace.companyBrain.currentVersionId ||
    workspace.roleBrain.currentVersionId !==
      workspace.roleBrain.latestApprovedVersionId ||
    workspace.state === "stale" ||
    workspace.state === "unavailable"
  ) {
    return "stale";
  }
  if (
    workspace.latestGeneration?.status === "pending" ||
    workspace.latestGeneration?.status === "processing" ||
    turn?.status === "pending" ||
    turn?.status === "processing"
  ) {
    return "active_work";
  }
  if (conversation?.promptAvailable !== true) {
    return "prompt_unavailable";
  }
  if (
    turn?.retryEligible === true &&
    (turn.status === "failed" ||
      turn.status === "dead_lettered" ||
      turn.status === "cancelled")
  ) {
    return "retry_required";
  }
  return null;
}

export function projectStrategyAgentConversation(
  workspace: StrategyWorkspaceSnapshot,
  conversation: StrategyConversationSnapshot | null,
): StrategyAgentConversationView {
  if (
    conversation !== null &&
    (conversation.roleId !== workspace.role.id ||
      conversation.strategyId !== workspace.strategy?.id)
  ) {
    throw new TypeError("strategy_conversation_scope_mismatch");
  }
  const version = workspace.currentVersion;
  const turn = latestTurn(conversation);
  const unavailableReason = conversationUnavailableReason(
    workspace,
    conversation,
  );
  const page =
    conversation === null
      ? Object.freeze({ messages: Object.freeze([]), olderCursor: null })
      : projectStrategyAgentConversationPage(
          workspace.role.id,
          conversation,
          workspace,
        );
  return Object.freeze({
    ...page,
    companyBrainVersionId: workspace.companyBrain.currentVersionId,
    conversationId: conversation?.conversationId ?? null,
    currentStrategyContentChecksum: version?.contentChecksum ?? null,
    currentStrategyLockVersion: workspace.strategy?.lockVersion ?? null,
    currentStrategyVersionId: version?.id ?? null,
    currentStrategyVersionNumber: version?.versionNumber ?? null,
    latestTurn:
      turn === null
        ? null
        : Object.freeze({
            attemptNumber: turn.attemptNumber,
            errorCode: turn.errorCode,
            executionAttemptCount: turn.executionAttemptCount,
            jobId: turn.jobId,
            retryEligible: turn.retryEligible,
            status: turn.status,
          }),
    roleBrainVersionId: workspace.roleBrain.currentVersionId,
    roleId: workspace.role.id,
    strategyId: workspace.strategy?.id ?? null,
    submitEligible: unavailableReason === null,
    unavailableReason,
  });
}

async function closeQuietly(database: Database | undefined) {
  await database?.close().catch(() => undefined);
}

/** Load private Strategy conversation data independently from the core card. */
export async function loadStrategyAgentData(
  roleId: string,
): Promise<StrategyAgentDataState> {
  const actor = await requireActiveMember();
  const correlationId = randomUUID();
  let database: Database | undefined;
  let results: readonly [
    Awaited<ReturnType<typeof loadStrategyWorkspace>>,
    Awaited<ReturnType<typeof loadStrategyConversation>>,
  ];
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    results = await Promise.all([
      loadStrategyWorkspace(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        roleId,
      }),
      loadStrategyConversation(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
        beforeMessageId: null,
        beforeSequenceNumber: null,
        roleId,
      }),
    ]);
    await database.close();
    database = undefined;
  } catch {
    webLogger.error(
      { correlation_id: correlationId },
      "strategy_agent_conversation_load_failed",
    );
    await closeQuietly(database);
    return Object.freeze({ correlationId, status: "unavailable" });
  }

  const [workspaceResult, conversationResult] = results;
  if (!workspaceResult.ok || !conversationResult.ok) {
    const error = !workspaceResult.ok
      ? workspaceResult.error
      : conversationResult.ok
        ? null
        : conversationResult.error;
    if (error?.kind === "forbidden") redirect("/not-authorized");
    return Object.freeze({ status: "not_found" });
  }
  return Object.freeze({
    conversation: projectStrategyAgentConversation(
      workspaceResult.workspace,
      conversationResult.conversation,
    ),
    status: "ready",
  });
}
